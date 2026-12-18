"""CI recipes contain only metadata; legal bodies stay in temporary build output."""
from copy import deepcopy
import gzip
import hashlib
import io
import json
from pathlib import Path
import shutil
import tarfile
from zipfile import ZipFile, ZipInfo
from urllib.error import HTTPError
from urllib.error import URLError
import ssl

import pytest

from tools import distribution_notices as notices


def put(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def tar(members):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as archive:
        for name, raw, kind in members:
            item = tarfile.TarInfo(name)
            item.type = kind
            item.size = len(raw)
            archive.addfile(item, io.BytesIO(raw))
    return data.getvalue()


@pytest.fixture
def case(tmp_path):
    root = tmp_path / "repo"
    for name in notices.LOCKS:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"locked\n")
    (root / "LICENSE").write_bytes(b"Synthetic application license\r\n")
    report_text = b"Synthetic runtime notice\r\n"
    source_text = b"Synthetic source notice\n```\n"
    report_sha, source_sha = map(notices.digest, (report_text, source_text))
    archive = tar([("package/LICENSE", source_text, tarfile.REGTYPE)])
    input_sha = notices.digest(archive)
    metadata = {
        "schema_version": 1, "distribution_approved": False,
        "lock_sha256": {name: [notices.digest(b"locked\n"), notices.digest(b"locked\r\n")] for name in notices.LOCKS},
        "components": [{"name": "synthetic", "version": "1.0", "ecosystem": "test",
                        "platforms": ["linux"], "sources": [{"url": "https://example.com/source.tgz", "sha256": input_sha}],
                        "notices": [source_sha, report_sha]}],
        "inputs": {"source": {"url": "https://example.com/source.tgz", "sha256": input_sha}},
        "notices": {source_sha: {"input": "source", "format": "tar", "member": "package/LICENSE", "notice_sha256": source_sha}},
    }
    manifest = root / "third_party/recipes.json"
    put(manifest, metadata)
    reports = tmp_path / "reports"
    for index, name in enumerate(("runtime-notice-evidence.json", "runtime-build-notices.json")):
        put(reports / name, {"schema_version": 1, "distribution_approved": False,
                            "runtime": {"system": "Linux", "lock_sha256": notices.digest(b"locked\n")},
                            "notice_texts": ([{"sha256": report_sha, "text": report_text.decode()}] if not index else [])})
    return {"root": root, "manifest": manifest, "platform": "linux", "reports": reports,
            "cache": tmp_path / "cache", "output": root / "build/distribution-notices/linux",
            "fetch": lambda url: archive}, metadata, archive


def test_generates_deterministic_inline_texts_without_approval_or_committed_corpus(case):
    args, metadata, _ = case
    result = notices.assemble(**args)
    assert result["distribution_approved"] is False
    assert result["texts"] == 2
    assert set(result["files"]) == {"THIRD_PARTY_NOTICES.md", "DEPENDENCY_SOURCES.md"}
    body = (args["output"] / "THIRD_PARTY_NOTICES.md").read_bytes()
    assert body.startswith(b"# Application License And Source\n")
    assert b"GPL-3.0-or-later" in body
    assert b"https://github.com/stt-development/something-to-tell" in body
    assert b"same GitHub release as this installer" in body
    assert b"Synthetic application license\r\n" in body
    assert b"Synthetic runtime notice\r\n" in body
    assert b"````text\nSynthetic source notice\n```\n" in body
    again = dict(args, output=args["output"].with_name("linux-again"),
                 fetch=lambda url: pytest.fail("cached input was downloaded again"))
    assert notices.assemble(**again)["files"] == result["files"]
    assert not list((args["root"] / "third_party").glob("*.txt"))
    with pytest.raises(FileExistsError):
        notices.assemble(**args)


@pytest.mark.parametrize("mutation", ["missing", "empty", "symlink"])
def test_missing_or_invalid_application_license_blocks_complete_output(case, mutation):
    args, _, _ = case
    path = args["root"] / "LICENSE"
    path.unlink()
    if mutation == "empty":
        path.write_bytes(b"")
    elif mutation == "symlink":
        path.symlink_to(args["root"] / "uv.lock")
    with pytest.raises(ValueError, match="notice_(application_license|text)_"):
        notices.assemble(**dict(args, fetch=lambda url: pytest.fail("must fail before download")))
    assert not args["output"].exists()


@pytest.mark.parametrize("mutation,code", [
    (lambda m: m.update(distribution_approved=True), "notice_recipe_scope_invalid"),
    (lambda m: m["lock_sha256"].update({"uv.lock": ["a" * 64]}), "notice_recipe_lock_changed"),
    (lambda m: m.update(components=[]), "notice_components_missing"),
    (lambda m: m["components"][0].update(sources=[]), "notice_components_missing"),
    (lambda m: m["components"][0].update(notices=[next(iter(m["notices"]))]), "notice_report_text_unreviewed"),
    (lambda m: next(iter(m["notices"].values())).update(notice_sha256="a" * 64), "notice_recipe_identity_changed"),
])
def test_rejects_changed_recipe_before_output(case, mutation, code):
    args, metadata, _ = case
    metadata = deepcopy(metadata)
    mutation(metadata)
    put(args["manifest"], metadata)
    with pytest.raises(ValueError, match=code):
        notices.assemble(**args)
    assert not args["output"].exists()


def test_bad_download_never_creates_complete_output_or_poisoned_cache(case):
    args, metadata, _ = case
    with pytest.raises(ValueError, match="notice_input_changed") as caught:
        notices.assemble(**dict(args, fetch=lambda url: b"modified source"))
    source = metadata["inputs"]["source"]
    assert str(caught.value) == (
        f"notice_input_changed: {source['url']} sha256 expected={source['sha256']} "
        f"actual={notices.digest(b'modified source')}"
    )
    assert not args["output"].exists()
    assert not list(args["cache"].iterdir())


def test_checks_report_identity_and_exact_text_bytes(case):
    args, _, _ = case
    path = args["reports"] / "runtime-notice-evidence.json"
    report = json.loads(path.read_bytes())
    report["runtime"]["lock_sha256"] = notices.digest(b"locked\r\n")
    put(path, report)
    with pytest.raises(ValueError, match="notice_report_identity_changed"):
        notices.assemble(**args)
    report["runtime"]["lock_sha256"] = notices.digest(b"locked\n")
    report["notice_texts"][0]["text"] = "different bytes"
    put(path, report)
    with pytest.raises(ValueError, match="notice_text_changed"):
        notices.assemble(**args)


def test_explicit_crlf_checkout_receipt_does_not_normalize_native_report(case):
    args, _, _ = case
    (args["root"] / "uv.lock").write_bytes(b"locked\r\n")
    for path in args["reports"].iterdir():
        report = json.loads(path.read_bytes())
        report["runtime"]["lock_sha256"] = notices.digest(b"locked\r\n")
        put(path, report)
    assert notices.assemble(**args)["texts"] == 2


@pytest.mark.parametrize("name", ["../LICENSE", "/LICENSE", "a/../LICENSE", "a\\LICENSE", "C:/LICENSE", "a//LICENSE"])
def test_archive_recipe_paths_cannot_escape(name):
    with pytest.raises(ValueError, match="notice_member_invalid"):
        notices.notice_bytes(tar([]), {"format": "tar", "member": name})


@pytest.mark.parametrize("kind", [tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.DIRTYPE])
def test_tar_links_and_directories_rejected(kind):
    raw = tar([("LICENSE", b"", kind)])
    with pytest.raises(ValueError, match="notice_archive_member_invalid"):
        notices.notice_bytes(raw, {"format": "tar", "member": "LICENSE"})


def test_duplicate_tar_member_is_not_implicitly_selected():
    raw = tar([("LICENSE", b"one", tarfile.REGTYPE), ("LICENSE", b"two", tarfile.REGTYPE)])
    with pytest.raises(ValueError, match="notice_archive_member_invalid"):
        notices.notice_bytes(raw, {"format": "tar", "member": "LICENSE"})


def test_zip_and_leading_c_header_preserve_verbatim_bytes():
    data = io.BytesIO()
    header = b"/* Synthetic copyright\r\n * terms */\r\n"
    with ZipFile(data, "w") as archive:
        archive.writestr("file.c", header + b"int example;\n")
    # Whitespace after the comment is not part of the header extraction rule.
    expected = header.rstrip(b"\r\n")
    recipe = {"format": "zip", "member": "file.c", "transform": "leading-c-comment", "notice_sha256": notices.digest(expected)}
    assert notices.notice_bytes(data.getvalue(), recipe) == expected


def test_zip_symlink_rejected():
    data = io.BytesIO()
    with ZipFile(data, "w") as archive:
        item = ZipInfo("LICENSE")
        item.create_system = 3
        item.external_attr = 0o120777 << 16
        archive.writestr(item, "../outside")
    with pytest.raises(ValueError, match="notice_archive_member_invalid"):
        notices.notice_bytes(data.getvalue(), {"format": "zip", "member": "LICENSE"})


def test_git_parses_legacy_debian_diff_without_applying_other_paths(tmp_path):
    text = b"Synthetic Debian notice\n"
    patch = b"--- package.orig/debian/copyright\n+++ package/debian/copyright\n@@ -0,0 +1 @@\n+" + text
    patch += b"--- package.orig/unrelated\n+++ package/unrelated\n@@ -0,0 +1 @@\n+unrelated\n"
    assert notices.notice_bytes(gzip.compress(patch), {"format": "debian-diff", "notice_sha256": notices.digest(text)}) == text
    assert not (tmp_path / "unrelated").exists()


def test_sha512_npm_pin_and_cache_symlink(case):
    args, _, archive = case
    recipe = {"url": "https://example.com/archive", "sha512": hashlib.sha512(archive).hexdigest()}
    assert notices.input_bytes(recipe, args["cache"], lambda url: archive) == archive
    path = args["cache"] / recipe["sha512"]
    path.unlink()
    path.symlink_to(args["manifest"])
    with pytest.raises(ValueError, match="notice_cache_symlink"):
        notices.input_bytes(recipe, args["cache"])


def test_stages_legal_resources_without_overwriting_runtime_resources(case):
    args, _, _ = case
    notices.assemble(**args)
    configuration = args["root"] / "build/config.json"
    put(configuration, {"bundle": {"resources": {"runtime/": "runtime/"}}})
    notices.stage(args["output"], configuration)
    resources = json.loads(configuration.read_bytes())["bundle"]["resources"]
    assert resources == {"runtime/": "runtime/", args["output"].resolve().as_posix() + "/": "licenses/"}
    with pytest.raises(ValueError, match="notice_resource_conflict"):
        notices.stage(args["output"], configuration)


def test_verifies_installed_payload_bytes_and_rejects_extras_and_symlinks(case, tmp_path):
    args, _, _ = case
    notices.assemble(**args)
    installed = tmp_path / "installed/licenses"
    shutil.copytree(args["output"], installed)
    notices.verify(args["output"], installed)
    path = installed / "THIRD_PARTY_NOTICES.md"
    path.write_bytes(path.read_bytes().replace(b"\r\n", b"\n"))
    with pytest.raises(ValueError, match="notice_installed_content_changed"):
        notices.verify(args["output"], installed)
    shutil.copyfile(args["output"] / path.name, path)
    extra = installed / "unexpected.txt"
    extra.write_bytes(b"not part of generated payload")
    with pytest.raises(ValueError, match="notice_payload_incomplete"):
        notices.verify(args["output"], installed)
    extra.unlink()
    extra.symlink_to(path)
    with pytest.raises(ValueError, match="notice_payload_invalid"):
        notices.verify(args["output"], installed)


def test_localized_vendor_json_retains_original_field_bytes():
    html = "<h2>Synthetic supplier</h2><p>Terms &amp; warranty.</p>"
    recipe = {"format": "json-field", "field": "evergreenHtml", "locale": "en-us",
              "notice_sha256": notices.digest(html.encode())}
    raw = json.dumps({"locale": "en-us", "evergreenHtml": html}).encode()
    assert notices.notice_bytes(raw, recipe) == html.encode()
    for changed in ({"locale": "ru-ru", "evergreenHtml": html}, {"locale": "en-us", "evergreenHtml": None}, []):
        with pytest.raises(ValueError, match="notice_json_field_invalid"):
            notices.notice_bytes(json.dumps(changed).encode(), recipe)
    with pytest.raises(ValueError, match="notice_text_changed"):
        notices.notice_bytes(raw, {**recipe, "notice_sha256": "0" * 64})
    with pytest.raises(ValueError, match="notice_json_field_invalid"):
        notices.notice_bytes(raw, {**recipe, "field": "../terms"})


def test_windows_terms_plain_presentation_preserves_scope_and_rejects_active_content():
    html = b"<h2>Synthetic terms</h2><p>Clause &amp; warranty.</p><p>https://example.com/privacy</p>"
    sha = notices.digest(html)
    setting = {"windows_runtime_terms": {"notice_sha256": sha, "locale": "en-us"}}
    result = notices.windows_terms_payload(setting, {sha: html})[notices.WINDOWS_TERMS]
    assert result.startswith(b"\xef\xbb\xbf")
    assert b"\n" not in result.replace(b"\r\n", b"")
    assert b"Synthetic terms\r\n\r\nClause & warranty." in result
    assert "УСЛОВИЯ УСТАНОВКИ В WINDOWS" in result.decode("utf-8-sig")
    assert b"https://example.com/privacy" in result
    heading = b"SOMETHING TO TELL ENGINE - WINDOWS INSTALLATION AGREEMENT"
    assert result.startswith(b"\xef\xbb\xbf" + heading)
    assert b"does not add restrictions to your rights in the application under the GPL" in result
    assert b"WebView2 Runtime only" in result and b"GPL-3.0-or-later" in result
    assert b"requirements for downstream agreement and notices" in result
    assert b"SmartScreen" in result and b"https://aka.ms/privacy" in result
    assert notices.windows_terms_payload({}, {}) == {}
    with pytest.raises(ValueError, match="notice_windows_terms_unreviewed"):
        notices.windows_terms_payload(setting, {})
    with pytest.raises(ValueError, match="notice_terms_active_content"):
        notices.windows_terms_payload(setting, {sha: b"<script>active()</script>"})


def test_windows_terms_are_generated_staged_and_checked_without_changing_application_license(case, tmp_path):
    args, metadata, archive = case
    html = b"<h2>Synthetic supplier terms</h2><p>Preserve every clause.</p>"
    sha = notices.digest(html)
    raw = json.dumps({"locale": "en-us", "evergreenHtml": html.decode()}).encode()
    metadata["windows_runtime_terms"] = {"notice_sha256": sha, "locale": "en-us"}
    metadata["components"][0]["platforms"] = ["windows"]
    metadata["components"][0]["notices"].append(sha)
    metadata["inputs"]["terms"] = {"url": "https://example.com/terms.json", "sha256": notices.digest(raw)}
    metadata["notices"][sha] = {"input": "terms", "format": "json-field", "field": "evergreenHtml",
                               "locale": "en-us", "notice_sha256": sha}
    put(args["manifest"], metadata)
    for path in args["reports"].iterdir():
        report = json.loads(path.read_bytes())
        report["runtime"]["system"] = "Windows"
        put(path, report)
    args = {**args, "platform": "windows", "output": tmp_path / "generated",
            "fetch": lambda url: raw if url.endswith("terms.json") else archive}
    license_before = (args["root"] / "LICENSE").read_bytes()
    result = notices.assemble(**args)
    assert set(result["files"]) == {"THIRD_PARTY_NOTICES.md", "DEPENDENCY_SOURCES.md", notices.WINDOWS_TERMS}
    assert html in (args["output"] / "THIRD_PARTY_NOTICES.md").read_bytes()
    configuration = tmp_path / "config.json"
    put(configuration, {"bundle": {"resources": {"runtime/": "runtime/"}}})
    notices.stage(args["output"], configuration)
    config = json.loads(configuration.read_bytes())
    assert config["bundle"]["licenseFile"] == (args["output"] / notices.WINDOWS_TERMS).resolve().as_posix()
    assert config["bundle"]["resources"]["runtime/"] == "runtime/"
    assert (args["root"] / "LICENSE").read_bytes() == license_before
    installed = tmp_path / "installed"
    shutil.copytree(args["output"], installed)
    notices.verify(args["output"], installed)
    (installed / notices.WINDOWS_TERMS).write_bytes(b"changed terms")
    with pytest.raises(ValueError, match="notice_installed_content_changed"):
        notices.verify(args["output"], installed)
    put(configuration, {"bundle": {"licenseFile": "another-page.txt"}})
    before = configuration.read_bytes()
    with pytest.raises(ValueError, match="notice_installer_license_conflict"):
        notices.stage(args["output"], configuration)
    assert configuration.read_bytes() == before


@pytest.mark.parametrize("url", ["http://example.com/a", "file:///LICENSE", "https://user:pass@example.com/a", "https://example.com/a?token=x", "https://example.com/a#secret", "https://example.com:8443/a"])
def test_only_public_https_references(url):
    with pytest.raises(ValueError, match="notice_url_invalid"):
        notices.public_url(url)


def test_download_identifies_project_and_keeps_https_and_size_checks(monkeypatch):
    calls = []

    def open_url(request, timeout):
        calls.append((request, timeout))
        response = io.BytesIO(b"supplier input")
        response.geturl = lambda: request.full_url
        return response

    monkeypatch.setattr(notices, "urlopen", open_url)
    assert notices.download("https://example.com/input") == b"supplier input"
    assert calls[0][0].get_header("User-agent").startswith("SomethingToTellEngine-notice-builder/")
    assert calls[0][1] == 60
    with pytest.raises(ValueError, match="notice_url_invalid"):
        notices.download("http://example.com/input")


def test_download_http_failure_identifies_only_the_validated_public_input(monkeypatch):
    url = "https://example.com/archive"

    def forbidden(*args, **kwargs):
        raise HTTPError(url, 403, "Forbidden", {}, None)

    monkeypatch.setattr(notices, "urlopen", forbidden)
    with pytest.raises(ValueError, match="notice_input_http_403: https://example.com/archive"):
        notices.download(url)


@pytest.mark.parametrize("redirect,accepted", [
    ("https://release-assets.githubusercontent.com/archive?signature=temporary", True),
    ("http://release-assets.githubusercontent.com/archive?signature=temporary", False),
    ("https://user:password@release-assets.githubusercontent.com/archive", False),
])
def test_signed_https_cdn_redirect_is_not_a_persisted_source_url(monkeypatch, redirect, accepted):
    def open_url(*args, **kwargs):
        response = io.BytesIO(b"supplier archive")
        response.geturl = lambda: redirect
        return response

    monkeypatch.setattr(notices, "urlopen", open_url)
    if accepted:
        assert notices.download("https://example.com/public-release") == b"supplier archive"
        with pytest.raises(ValueError, match="notice_url_invalid"):
            notices.public_url(redirect)
    else:
        with pytest.raises(ValueError, match="notice_url_invalid"):
            notices.download("https://example.com/public-release")


def test_short_response_retries_before_hashing_or_caching(monkeypatch, tmp_path):
    payload = b"complete archive"
    replies = iter([payload[:3], payload])
    delays = []

    def open_url(request, timeout):
        response = io.BytesIO(next(replies))
        response.length = len(payload)
        response.geturl = lambda: request.full_url
        return response

    monkeypatch.setattr(notices, "urlopen", open_url)
    monkeypatch.setattr(notices.time, "sleep", delays.append)
    recipe = {"url": "https://example.com/archive", "sha256": notices.digest(payload)}
    assert notices.input_bytes(recipe, tmp_path) == payload
    assert delays == [5]
    assert (tmp_path / recipe["sha256"]).read_bytes() == payload


def test_transient_connection_reset_retries_a_bounded_get(monkeypatch):
    attempts, delays = [], []

    def open_url(request, timeout):
        attempts.append(request.full_url)
        if len(attempts) < 3:
            raise URLError(ConnectionResetError("synthetic connection reset"))
        response = io.BytesIO(b"supplier input")
        response.geturl = lambda: request.full_url
        return response

    monkeypatch.setattr(notices, "urlopen", open_url)
    monkeypatch.setattr(notices.time, "sleep", delays.append)
    assert notices.download("https://example.com/archive") == b"supplier input"
    assert len(attempts) == 3 and delays == [5, 15]


def test_snapshot_can_recover_after_three_transient_responses(monkeypatch, tmp_path):
    url = "https://snapshot.ubuntu.com/ubuntu/archive"
    payload = b"pinned supplier bytes"
    delays = []
    responses = iter((502, 503, 503, None))

    def open_url(request, timeout):
        assert request.full_url == url
        code = next(responses)
        if code:
            raise HTTPError(url, code, "Temporary failure", {}, None)
        response = io.BytesIO(payload)
        response.geturl = lambda: url
        return response

    monkeypatch.setattr(notices, "urlopen", open_url)
    monkeypatch.setattr(notices.time, "sleep", delays.append)
    assert notices.input_bytes({"url": url, "sha256": notices.digest(payload)}, tmp_path) == payload
    assert delays == [5, 15, 40]


@pytest.mark.parametrize("error,expected_attempts", [
    (HTTPError("https://example.com/archive", 403, "Forbidden", {}, None), 1),
    (HTTPError("https://example.com/archive", 404, "Missing", {}, None), 1),
    (HTTPError("https://example.com/archive", 503, "Unavailable", {}, None), 4),
    (URLError(ConnectionResetError("synthetic reset")), 4),
    (URLError(ssl.SSLCertVerificationError(1, "synthetic certificate failure")), 1),
])
def test_retry_limit_never_waives_forbidden_inputs_or_tls_validation(monkeypatch, error, expected_attempts):
    attempts = []

    def open_url(*args, **kwargs):
        attempts.append(1)
        raise error

    monkeypatch.setattr(notices, "urlopen", open_url)
    monkeypatch.setattr(notices.time, "sleep", lambda seconds: None)
    with pytest.raises(ValueError, match="notice_input_(http|network)"):
        notices.download("https://example.com/archive")
    assert len(attempts) == expected_attempts


@pytest.mark.parametrize("source", ["missing", "corrupt", "bad_mirror", "forbidden", "tls", "unlisted", "other"])
def test_ubuntu_fallback_keeps_the_original_digest_and_trust_boundary(tmp_path, monkeypatch, source):
    payload = b"reviewed source"
    sha = notices.digest(payload)
    url = "https://archive.ubuntu.com/pool/package~1.tar.xz"
    if source == "other":
        url = "https://example.com/pool/package~1.tar.xz"
    mirror = ("https://github.com/stt-development/something-to-tell-dependency-sources/"
              "releases/download/v0.2.0/SomethingToTellEngine-0.2.0-linux-SOURCE-package-1.tar.xz")
    monkeypatch.setattr(notices, "__file__", str(tmp_path / "tools/distribution_notices.py"))
    review = tmp_path / "third_party/distribution-review.json"
    review.parent.mkdir()
    sources = [] if source == "unlisted" else [{"name": "package-1.tar.xz", "sha256": sha}]
    review.write_text(json.dumps({"platforms": {"linux": {"required_sources": sources}}}))
    calls = []

    def open_url(request, timeout):
        calls.append(request.full_url)
        if request.full_url == url:
            if source == "tls":
                raise URLError(ssl.SSLCertVerificationError(1, "bad certificate"))
            if source != "corrupt":
                raise HTTPError(url, 403 if source == "forbidden" else 404, "unavailable", {}, None)
        response = io.BytesIO(payload if source == "missing" else b"altered")
        response.geturl = lambda: request.full_url
        return response

    monkeypatch.setattr(notices, "urlopen", open_url)
    recipe = {"url": url, "sha256": sha}
    cache = tmp_path / "cache"
    if source == "missing":
        assert notices.input_bytes(recipe, cache) == payload
        assert notices.input_bytes(recipe, cache) == payload
    else:
        with pytest.raises(ValueError, match="notice_input_"):
            notices.input_bytes(recipe, cache)
        assert not (cache / sha).exists()
    assert calls == ([url, mirror] if source in {"missing", "bad_mirror"} else [url])


def test_tracked_recipe_graph_contains_metadata_only_and_covers_each_notice():
    root = Path(__file__).parents[3]
    def unique_keys(pairs):
        assert len(pairs) == len(dict(pairs)), "duplicate recipe key"
        return dict(pairs)
    metadata = json.loads((root / "third_party/distribution-notice-recipes.json").read_bytes(), object_pairs_hook=unique_keys)
    assert metadata["schema_version"] == 1
    assert metadata["distribution_approved"] is False
    assert metadata["components"] and metadata["inputs"] and metadata["notices"]
    required = {sha for item in metadata["components"] for sha in item["notices"]}
    assert required == metadata["notices"].keys()
    assert set(metadata["lock_sha256"]) == set(notices.LOCKS)
    for item in metadata["components"]:
        assert item["sources"] and item["notices"]
        assert set(item) <= {"ecosystem", "name", "version", "platforms", "sources", "notices", "scope"}
        assert set(item["platforms"]) <= notices.SYSTEMS.keys()
        for source in item["sources"]:
            notices.public_url(source["url"])
    for sha, recipe in metadata["notices"].items():
        assert recipe["notice_sha256"] == notices.checked_sha(sha)
        assert set(recipe) <= {"input", "format", "notice_sha256", "member", "transform", "field", "locale"}
        if recipe["format"] == "json-field":
            assert recipe["field"] == "evergreenHtml" and recipe["locale"] == "en-us"
        if recipe["format"] == "report":
            assert "input" not in recipe
        else:
            assert recipe["input"] in metadata["inputs"]
        if "member" in recipe:
            notices.safe_member(recipe["member"])
    for item in metadata["inputs"].values():
        assert set(item) in ({"url", "sha256"}, {"url", "sha512"})
        notices.public_url(item["url"])


def test_gnu_archive_mirror_retains_exact_previously_reviewed_text_hashes():
    root = Path(__file__).parents[3]
    metadata = json.loads((root / "third_party/distribution-notice-recipes.json").read_bytes())
    expected = {
        "https://ftp.gnu.org/gnu/Licenses/lgpl-2.1.txt": "20e50fe7aae3e56378ebf0417d9de904f55a0e61e4df315333e632a4d3555d95",
        "https://ftp.gnu.org/gnu/Licenses/fdl-1.2.txt": "2652c22ba086f92e55ae4a9f9c890ad4766ffd7814a73d318e22a597edf857a4",
    }
    actual = {item["url"]: item["sha256"] for item in metadata["inputs"].values() if item["url"].startswith("https://ftp.gnu.org/")}
    assert actual == expected
    assert not any("www.gnu.org" in item["url"] for item in metadata["inputs"].values())


def test_installer_notices_retain_full_supplier_texts_without_cross_platform_leakage():
    root = Path(__file__).parents[3]
    metadata = json.loads((root / "third_party/distribution-notice-recipes.json").read_bytes())
    installers = {item["name"]: item for item in metadata["components"] if item["ecosystem"] == "installer"}
    expected = {
        "NSIS": ("3.11", {"e7dd514003ab96cb3ddccbc028fe5c795fccf57dc41f21cfb9d4dd16ead23bf5": "nsis-3.11/COPYING"}),
        "nsis-tauri-utils": ("0.5.3", {
            "1c1020fa10a6bf318717e82c911bcc54ebdfb9bb280460ae332bcb2f82f57fbe": "LICENSE_MIT",
            # Identical Apache bytes share the already pinned supplier recipe.
            "0d542e0c8804e39aa7f37eb00da5a762149dc682d7829451287e11b938e94594": "LICENSE-APACHE",
        }),
    }
    for name, (version, members) in expected.items():
        component = installers[name]
        assert component["version"] == version and component["platforms"] == ["windows"]
        assert set(component["notices"]) == members.keys()
        for sha, member in members.items():
            recipe = metadata["notices"][sha]
            assert recipe["member"].endswith(member)
            assert "transform" not in recipe  # Retain copyright, all terms and the LZMA exception verbatim.
            assert "sha256" in metadata["inputs"][recipe["input"]]


def test_rust_library_notice_matches_pinned_native_toolchains_and_excludes_toolchain_report():
    import yaml

    root = Path(__file__).parents[3]
    metadata = json.loads((root / "third_party/distribution-notice-recipes.json").read_bytes())
    component, = [item for item in metadata["components"] if item["ecosystem"] == "rust-standard-library"]
    assert component["version"] == "1.100.0"
    assert set(component["platforms"]) == notices.SYSTEMS.keys()
    recipe = metadata["notices"]["626556344c12679d7cab2c1aa2ce80de01937b62c2c88c62f0650a469be18799"]
    assert recipe["member"].endswith("/COPYRIGHT-library.html")
    assert "transform" not in recipe
    assert metadata["inputs"][recipe["input"]]["sha256"] == "f1d0b1dec81dab6f523cd098507763487b0d4bd7fd2c87582f154128719be03b"
    assert not any(item.get("member", "").endswith("/COPYRIGHT.html") for item in metadata["notices"].values())
    for platform in component["platforms"]:
        workflow = yaml.safe_load((root / f".github/workflows/{platform}-candidate.yml").read_text())
        steps = workflow["jobs"][f"{platform}-candidate"]["steps"]
        toolchain = next(i for i, step in enumerate(steps) if step.get("uses") == "dtolnay/rust-toolchain@1.100.0")
        record = next(i for i, step in enumerate(steps) if "rustc --version" in step.get("run", ""))
        assert toolchain < record


def test_appimage_static_inputs_preserve_exact_versions_and_library_notices():
    root = Path(__file__).parents[3]
    metadata = json.loads((root / "third_party/distribution-notice-recipes.json").read_bytes())
    components = {item["name"]: item for item in metadata["components"] if item["ecosystem"] == "appimage-runtime-static"}
    assert {name: item["version"] for name, item in components.items()} == {
        "type2-runtime": "fedfad51acc2860b2916a1eef32ba4a500ff31ef", "libfuse": "3.15.0",
        "squashfuse": "0.5.2", "musl": "1.2.5-r11", "mimalloc2": "2.1.7-r0",
        "zstd": "1.5.6-r2", "zlib": "1.3.2-r1",
    }
    for item in components.values():
        assert item["platforms"] == ["linux"] and item["notices"]
        assert "sha256" in item["sources"][0]
    assert "aa154fc9070614bbe7921f89db11efd1dba7a1f3a41685958110e2230f9c0ca1" in components["type2-runtime"]["notices"]
    assert {"dc626520dcd53a22f727af3ee42c770e56c97a64fe3adb063799d8ab032fe551",
            "b8832d9caaa075bbbd2aef24efa09f8b7ab66a832812d88c602da0c7b4397fad"} <= set(components["libfuse"]["notices"])
    fuse_headers = [metadata["notices"][sha] for sha in components["libfuse"]["notices"]
                   if metadata["notices"][sha].get("transform") == "leading-c-comment"]
    assert len(fuse_headers) >= 20  # Preserve original library/include copyright headers, not source bodies.
    assert any("patches/libfuse" in source["url"] for source in components["libfuse"]["sources"])
    assert any("c973d294927355eac1d2a6e97d86e41fbab8ffda" in source["url"] for source in components["zlib"]["sources"])
    # A mirror change must preserve the reviewed archive, not just its extracted license.
    zlib = components["zlib"]
    recipe = metadata["notices"][zlib["notices"][0]]
    assert metadata["inputs"][recipe["input"]] == zlib["sources"][0] == {
        "url": "https://github.com/madler/zlib/releases/download/v1.3.2/zlib-1.3.2.tar.gz",
        "sha256": "bb329a0a2cd0274d05519d61c667c062e06990d72e125ee2dfa8de64f0119d16",
    }
    workflow = (root / ".github/workflows/linux-candidate.yml").read_text()
    assert "617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46" in workflow


@pytest.mark.parametrize("platform", ["linux", "macos", "windows"])
def test_ci_generates_and_stages_before_packaging_without_uploading_on_pr(platform):
    import yaml

    root = Path(__file__).parents[3]
    workflow = yaml.safe_load((root / f".github/workflows/{platform}-candidate.yml").read_text())
    native = workflow["jobs"][f"{platform}-candidate"]
    steps = native["steps"]
    generation = next(step for step in steps if f"distribution_notices.py {platform} --reports" in step.get("run", ""))
    assert "if" not in generation
    assert "--configuration" in generation["run"]
    scripts = "\n".join(step.get("run", "") for step in steps)
    assert scripts.index("scripts.runtime_build_notices") < scripts.index(f"distribution_notices.py {platform} --reports")
    assert scripts.index(f"distribution_notices.py {platform} --reports") < scripts.index("tauri.js build" if platform == "windows" else "tauri build")
    if platform != "windows":
        assert f"distribution_notices.py {platform} --verify" in scripts
    for step in steps:
        if step.get("uses", "").startswith("actions/upload-artifact") and "draft-packages" in step["with"]["path"]:
            assert "workflow_dispatch" in step["if"] and "draft_release_id != ''" in step["if"]
