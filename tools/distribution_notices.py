"""Generate legal texts in ignored build output from hash-pinned public recipes.

Recipe metadata is not redistribution approval. The independent draft-delivery
gate still owns source review, build identity and permission to transfer binaries.
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
from html.parser import HTMLParser
from http.client import IncompleteRead
import io
import json
from pathlib import Path
import re
import subprocess
import ssl
import tarfile
import tempfile
import time
from urllib.parse import urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from zipfile import ZipFile

LOCKS = ("uv.lock", "pnpm-lock.yaml", "apps/desktop/src-tauri/Cargo.lock")
SYSTEMS = {"linux": "Linux", "macos": "Darwin", "windows": "Windows"}
MAX_INPUT = 128 * 1024 * 1024
MAX_TEXT = 2 * 1024 * 1024
MAX_REPORT = 16 * 1024 * 1024
DOWNLOAD_RETRY_DELAYS = (5, 15, 40)
HEADER = re.compile(rb"\A(?:\s*(?:/\*.*?\*/|//[^\n]*(?:\n|$)))+", re.S)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def checked_sha(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{64}", value):
        raise ValueError("notice_sha_invalid")
    return value


def public_url(value: str, *, redirected=False) -> str:
    url = urlsplit(value)
    if (url.scheme != "https" or not url.hostname or url.username or url.password
            or url.port not in (None, 443) or (url.query and not redirected) or url.fragment
            or any(ord(char) < 33 for char in value)):
        raise ValueError("notice_url_invalid")
    return value


def safe_member(name: str) -> str:
    if (not isinstance(name, str) or not name or "\\" in name or ":" in name
            or any(ord(char) < 32 for char in name)
            or any(part in ("", ".", "..") for part in name.split("/"))):
        raise ValueError("notice_member_invalid")
    return name


class SourceUnavailable(ValueError):
    """Only transport outages and missing files may use a reviewed mirror."""


def download(url: str) -> bytes:
    # Public archive hosts may reject Python's generic default user agent. Identify
    # this build client, without adding credentials or weakening hash/TLS checks.
    request = Request(public_url(url), headers={
        "User-Agent": "SomethingToTellEngine-notice-builder/1.0 (+https://github.com/stt-development/something-to-tell)",
    })
    for attempt in range(len(DOWNLOAD_RETRY_DELAYS) + 1):
        final_attempt = attempt == len(DOWNLOAD_RETRY_DELAYS)
        try:
            with urlopen(request, timeout=60) as response:
                # GitHub's public release assets redirect to expiring signed HTTPS
                # CDN URLs. Never persist/log those queries in the source recipes.
                public_url(response.geturl(), redirected=True)
                expected_length = getattr(response, "length", None)
                data = response.read(MAX_INPUT + 1)
                # A bounded HTTPResponse.read can silently stop early on a broken connection.
                if expected_length is not None and len(data) < expected_length <= MAX_INPUT:
                    raise IncompleteRead(data, expected_length - len(data))
            if len(data) > MAX_INPUT:
                raise ValueError("notice_input_too_large")
            return data
        except HTTPError as error:
            # Retry only temporary upstream failures, not missing/forbidden inputs.
            transient = error.code in (429, 500, 502, 503, 504)
            if error.code in (404, 410) or (transient and final_attempt):
                raise SourceUnavailable(f"notice_input_http_{error.code}: {url}") from error
            if not transient:
                raise ValueError(f"notice_input_http_{error.code}: {url}") from error
        except (URLError, TimeoutError, ConnectionError, IncompleteRead) as error:
            reason = error.reason if isinstance(error, URLError) else error
            if isinstance(reason, ssl.SSLError):
                raise ValueError(f"notice_input_network_failed: {url}") from error
            if final_attempt:
                raise SourceUnavailable(f"notice_input_network_failed: {url}") from error
        # Idempotent public GET only. Hash validation happens after download and
        # is never retried, skipped or replaced with another source's bytes.
        time.sleep(DOWNLOAD_RETRY_DELAYS[attempt])
    raise AssertionError("unreachable notice download attempt")


def fetch_with_companion(url: str, sha: str, fetch) -> bytes:
    """Reuse the last published source set, never the draft being assembled."""
    try:
        return fetch(url)
    except SourceUnavailable:
        if urlsplit(url).hostname not in {"archive.ubuntu.com", "security.ubuntu.com", "snapshot.ubuntu.com"}:
            raise
        review = Path(__file__).resolve().parents[1] / "third_party/distribution-review.json"
        sources = json.loads(review.read_bytes())["platforms"]["linux"]["required_sources"]
        # Published asset names may differ from Ubuntu names (e.g. ~ becomes -).
        name = next((item["name"] for item in sources if item["sha256"] == sha), None)
        if not name or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,159}", name):
            raise
        mirror = ("https://github.com/stt-development/something-to-tell-dependency-sources/"
                  f"releases/download/v0.2.0/SomethingToTellEngine-0.2.0-linux-SOURCE-{name}")
        return fetch(mirror)


def input_bytes(recipe: dict, cache: Path, fetch=download) -> bytes:
    algorithms = [name for name in ("sha256", "sha512") if name in recipe]
    if len(algorithms) != 1:
        raise ValueError("notice_input_digest_invalid")
    algorithm = algorithms[0]
    sha = recipe[algorithm]
    if not isinstance(sha, str) or not re.fullmatch(r"[a-f0-9]{%d}" % (64 if algorithm == "sha256" else 128), sha):
        raise ValueError("notice_input_digest_invalid")
    url = public_url(recipe["url"])
    cache.mkdir(parents=True, exist_ok=True)
    path = cache / sha
    if cache.is_symlink() or path.is_symlink():
        raise ValueError("notice_cache_symlink")
    if path.exists() and (not path.is_file() or path.stat().st_size > MAX_INPUT):
        raise ValueError("notice_cache_invalid")
    data = path.read_bytes() if path.exists() else fetch_with_companion(url, sha, fetch)
    if len(data) > MAX_INPUT:
        raise ValueError(f"notice_input_too_large: {url}")
    actual = hashlib.new(algorithm, data).hexdigest()
    if actual != sha:
        # Report only the pinned public URL, never a signed redirect or response body.
        raise ValueError(f"notice_input_changed: {url} {algorithm} expected={sha} actual={actual}")
    if not path.exists():
        path.write_bytes(data)
    return data


def notice_bytes(data: bytes, recipe: dict) -> bytes:
    """Read one regular member only; never unpack supplier paths onto disk."""
    kind = recipe["format"]
    if kind == "tar":
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            name = safe_member(recipe["member"])
            matches = [item for item in archive.getmembers() if item.name == name]
            if len(matches) != 1 or not matches[0].isfile() or matches[0].size > MAX_TEXT:
                raise ValueError("notice_archive_member_invalid")
            data = archive.extractfile(matches[0]).read(MAX_TEXT + 1)
    elif kind == "zip":
        with ZipFile(io.BytesIO(data)) as archive:
            name = safe_member(recipe["member"])
            matches = [item for item in archive.infolist() if item.filename == name]
            if (len(matches) != 1 or matches[0].is_dir() or matches[0].file_size > MAX_TEXT
                    or (matches[0].external_attr >> 16) & 0o170000 == 0o120000):
                raise ValueError("notice_archive_member_invalid")
            data = archive.read(matches[0])
    elif kind == "debian-diff":
        # Old source packages store copyright as an added file in a Debian diff.
        # Delegate patch parsing to Git, restricted to this single owned path.
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
            patch = stream.read(MAX_INPUT + 1)
        if len(patch) > MAX_INPUT:
            raise ValueError("notice_input_too_large")
        with tempfile.TemporaryDirectory(prefix="stt-notice-patch-") as temporary:
            subprocess.run(["git", "apply", "--no-index", "--include=debian/copyright",
                            "--whitespace=nowarn", "-"], cwd=temporary, input=patch,
                           check=True, capture_output=True)
            path = Path(temporary) / "debian/copyright"
            if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_TEXT:
                raise ValueError("notice_patch_invalid")
            data = path.read_bytes()
    elif kind == "json-field":
        # Vendor terms are served as a structured, localized document, not a page scrape.
        if len(data) > MAX_TEXT:
            raise ValueError("notice_text_invalid")
        document = json.loads(data)
        field = recipe.get("field")
        if (not isinstance(document, dict) or not isinstance(field, str)
                or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}", field)
                or not isinstance(recipe.get("locale"), str)
                or not re.fullmatch(r"[a-z]{2}-[a-z]{2}", recipe["locale"])
                or document.get("locale") != recipe.get("locale")
                or not isinstance(document.get(field), str)):
            raise ValueError("notice_json_field_invalid")
        data = document[field].encode("utf-8")
    elif kind != "raw":
        raise ValueError("notice_format_invalid")
    transform = recipe.get("transform")
    if transform == "leading-c-comment":
        prefix = HEADER.match(data)
        if not prefix:
            raise ValueError("notice_header_missing")
        data = prefix[0]
    elif transform is not None:
        raise ValueError("notice_transform_invalid")
    validate_text(data, recipe["notice_sha256"])
    return data


def validate_text(data: bytes, sha: str) -> None:
    if not data or len(data) > MAX_TEXT or b"\0" in data:
        raise ValueError("notice_text_invalid")
    data.decode("utf-8-sig")
    if digest(data) != checked_sha(sha):
        raise ValueError("notice_text_changed")


def report_texts(root: Path, reports: Path, platform: str) -> dict[str, bytes]:
    texts = {}
    for name in ("runtime-notice-evidence.json", "runtime-build-notices.json"):
        path = reports / name
        if path.is_symlink() or path.stat().st_size > MAX_REPORT:
            raise ValueError("notice_report_invalid")
        report = json.loads(path.read_bytes())
        runtime = report["runtime"]
        # Compare the actual checkout, never normalize native evidence hashes.
        if (report.get("schema_version") != 1 or report.get("distribution_approved") is not False
                or runtime["system"] != SYSTEMS[platform]
                or runtime["lock_sha256"] != digest((root / "uv.lock").read_bytes())):
            raise ValueError("notice_report_identity_changed")
        for item in report["notice_texts"]:
            raw = item["text"].encode("utf-8")
            validate_text(raw, item["sha256"])
            texts[item["sha256"]] = raw
    return texts


def fenced_text(raw: bytes) -> bytes:
    # Upstream Markdown must not be able to terminate its enclosing notice block.
    fence = b"`" * max(3, max((len(m[0]) + 1 for m in re.finditer(rb"`+", raw)), default=0))
    return fence + b"text\n" + raw + b"\n" + fence + b"\n"


def application_notice(root: Path) -> bytes:
    path = root / "LICENSE"
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_TEXT:
        raise ValueError("notice_application_license_missing_or_invalid")
    raw = path.read_bytes()
    validate_text(raw, digest(raw))
    # The draft gate binds the tag/commit separately. Keeping this notice stable
    # avoids a self-referential hash when its review is committed to that source.
    return (b"# Application License And Source\n\n"
            b"Something To Tell Engine's original application source is licensed under "
            b"GPL-3.0-or-later: GNU GPL version 3 or, at your option, any later version.\n\n"
            b"Application source and build instructions: "
            b"<https://github.com/stt-development/something-to-tell>. "
            b"Obtain the matching source from the Source code downloads and README "
            b"of the same GitHub release as this installer. Third-party components "
            b"retain their separate licenses and notices below.\n\n"
            + fenced_text(raw) + b"\n")


class TermsText(HTMLParser):
    """Plain installer presentation only; the original vendor HTML stays in notices."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            raise ValueError("notice_terms_active_content")
        if tag in ("p", "div", "h1", "h2", "h3", "li", "br"):
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in ("p", "div", "h1", "h2", "h3", "li"):
            self.parts.append("\n")

    def handle_data(self, data):
        self.parts.append(data)


WINDOWS_TERMS = "licenses/WEBVIEW2_INSTALLATION_TERMS.txt"


def windows_terms_payload(metadata: dict, texts: dict[str, bytes]) -> dict[str, bytes]:
    setting = metadata.get("windows_runtime_terms")
    if setting is None:
        return {}
    sha = checked_sha(setting["notice_sha256"])
    if setting.get("locale") != "en-us" or sha not in texts:
        raise ValueError("notice_windows_terms_unreviewed")
    parser = TermsText()
    parser.feed(texts[sha].decode("utf-8"))
    parser.close()
    paragraphs = [" ".join(line.split()) for line in "".join(parser.parts).splitlines() if line.strip()]
    if not paragraphs:
        raise ValueError("notice_windows_terms_empty")
    cover = (
        "SOMETHING TO TELL ENGINE - WINDOWS INSTALLATION AGREEMENT\n\n"
        "Application. Something To Tell Engine is licensed under GPL-3.0-or-later. "
        "See the full license and matching source directions in the bundled THIRD_PARTY_NOTICES.md. "
        "This agreement does not add restrictions to your rights in the application under the GPL.\n\n"
        "Separate component. By accepting the WebView2 terms on this page, you agree to the "
        "Microsoft terms reproduced below for the WebView2 Runtime only. "
        "If you redistribute that component, you must comply with those terms, including "
        "the requirements for downstream agreement and notices.\n\n"
        "WebView2 includes Microsoft Defender SmartScreen and collects/sends user information "
        "to Microsoft. See https://aka.ms/privacy and "
        "https://learn.microsoft.com/en-us/microsoft-edge/privacy-whitepaper#smartscreen .\n\n"
        "Full vendor terms follow in their original English language. "
        "The original HTML is also retained in THIRD_PARTY_NOTICES.md.\n\n"
        "SOMETHING TO TELL ENGINE: УСЛОВИЯ УСТАНОВКИ В WINDOWS\n\n"
        "Приложение. Something To Tell Engine распространяется по лицензии GPL-3.0-or-later. "
        "Полный текст лицензии и ссылка на исходный код этой версии приведены в THIRD_PARTY_NOTICES.md. "
        "Это соглашение не ограничивает права на приложение, предоставляемые GPL.\n\n"
        "Отдельный компонент. Принимая условия WebView2 на этой странице, вы соглашаетесь "
        "с приведёнными ниже условиями Microsoft только для WebView2 Runtime. "
        "При его дальнейшем распространении необходимо соблюдать эти условия, в том числе требования "
        "к согласию получателей и уведомлениям.\n\n"
        "WebView2 включает Microsoft Defender SmartScreen и собирает/передаёт "
        "сведения о пользователе Microsoft. Сведения о конфиденциальности: "
        "https://aka.ms/privacy ; SmartScreen: "
        "https://learn.microsoft.com/en-us/microsoft-edge/privacy-whitepaper#smartscreen .\n\n"
        "Ниже приведены полные условия поставщика на английском языке. "
        "Это уведомление не заменяет и не переводит соглашение Microsoft.\n\n"
    )
    # NSIS LicenseData detects its own encoding, independent of -INPUTCHARSET.
    # Use an explicit BOM and Windows line endings for the native RichEdit page.
    presentation = cover + "\n\n".join(paragraphs) + "\n"
    return {WINDOWS_TERMS: presentation.replace("\n", "\r\n").encode("utf-8-sig")}


def render(components: list[dict], texts: dict[str, bytes]) -> dict[str, bytes]:
    notices = [b"# Third-Party Notices\n\nGenerated from pinned legal inputs. "
               b"Conservative input scope is not a claim that every listed component is shipped.\n\n"]
    sources = ["# Dependency Sources\n\nExact-version supplier references and build recipes. "
               "Availability of a URL is not proof of corresponding-source or relinking compliance.\n\n"]
    for item in components:
        title = f"{item['name']} {item['version']} ({item['ecosystem']})"
        if any(char in title for char in "\r\n<>"):
            raise ValueError("notice_component_invalid")
        refs = ", ".join(f"[text](#notice-{sha})" for sha in item["notices"])
        notices.append(f"- **{title}**: {refs}\n".encode())
        sources.append(f"## {title}\n\n")
        if item.get("scope"):
            sources.append(item["scope"] + "\n\n")
        for source in item["sources"]:
            sources.append(f"- <{public_url(source['url'])}>\n")
            if source.get("sha256"):
                sources.append(f"  SHA-256: `{checked_sha(source['sha256'])}`\n")
            if source.get("sha512"):
                sha = source["sha512"]
                if not isinstance(sha, str) or not re.fullmatch(r"[a-f0-9]{128}", sha):
                    raise ValueError("notice_source_digest_invalid")
                sources.append(f"  SHA-512: `{sha}`\n")
            if source.get("build_recipe"):
                sources.append(f"  Build recipe: <{public_url(source['build_recipe'])}>\n")
        sources.append("\n")
    for sha, raw in sorted(texts.items()):
        notices.extend([f'\n<a id="notice-{sha}"></a>\n\n## {sha}\n\n'.encode(),
                        fenced_text(raw)])
    return {"THIRD_PARTY_NOTICES.md": b"".join(notices),
            "DEPENDENCY_SOURCES.md": "".join(sources).encode("utf-8")}


def assemble(root: Path, manifest: Path, platform: str, reports: Path, cache: Path,
             output: Path, fetch=download) -> dict:
    metadata = json.loads(manifest.read_bytes())
    if metadata.get("schema_version") != 1 or metadata.get("distribution_approved") is not False:
        raise ValueError("notice_recipe_scope_invalid")
    if platform not in SYSTEMS:
        raise ValueError("notice_platform_invalid")
    # Recipe receipts describe source content; accept explicit LF/CRLF checkout
    # variants here only. Native build reports above still bind exact raw bytes.
    for name in LOCKS:
        raw = (root / name).read_bytes()
        if digest(raw) not in metadata["lock_sha256"][name]:
            raise ValueError("notice_recipe_lock_changed")
    components = [item for item in metadata["components"] if platform in item["platforms"]]
    required = {checked_sha(sha) for item in components for sha in item["notices"]}
    if not components or not required or any(not item["notices"] or not item["sources"] for item in components):
        raise ValueError("notice_components_missing")
    application = application_notice(root)
    texts = report_texts(root, reports, platform)
    if not texts.keys() <= required:
        raise ValueError("notice_report_text_unreviewed")
    for sha in sorted(required - texts.keys()):
        recipe = metadata["notices"][sha]
        if recipe["notice_sha256"] != sha:
            raise ValueError("notice_recipe_identity_changed")
        if recipe["format"] == "report":
            raise ValueError("notice_required_report_text_missing")
        data = input_bytes(metadata["inputs"][recipe["input"]], cache, fetch)
        texts[sha] = notice_bytes(data, recipe)
    payload = render(components, {sha: texts[sha] for sha in sorted(required)})
    if platform == "windows":
        payload.update(windows_terms_payload(metadata, {sha: texts[sha] for sha in sorted(required)}))
    payload["THIRD_PARTY_NOTICES.md"] = application + payload["THIRD_PARTY_NOTICES.md"]
    # Resolve everything before creating output, so failures never look complete.
    output.mkdir(parents=True, exist_ok=False)
    for name, data in payload.items():
        path = output / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return {"schema_version": 1, "platform": platform, "distribution_approved": False,
            "components": len(components), "texts": len(required),
            "files": {name: digest(data) for name, data in payload.items()}}


def stage(output: Path, configuration: Path) -> None:
    verify(output, output)
    config = json.loads(configuration.read_bytes())
    resources = config["bundle"].setdefault("resources", {})
    if not isinstance(resources, dict) or "licenses/" in resources.values():
        raise ValueError("notice_resource_conflict")
    resources[output.resolve().as_posix() + "/"] = "licenses/"
    terms = output / WINDOWS_TERMS
    if terms.is_file():
        if config["bundle"].get("licenseFile"):
            raise ValueError("notice_installer_license_conflict")
        # Reuse Tauri's ordinary NSIS license page; never replace the root GPL file.
        config["bundle"]["licenseFile"] = terms.resolve().as_posix()
    configuration.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8", newline="\n")


def verify(output: Path, installed: Path) -> None:
    """Packaging parity only; never turn a candidate into an approved release."""
    expected_names = {"THIRD_PARTY_NOTICES.md", "DEPENDENCY_SOURCES.md"}
    if (output / WINDOWS_TERMS).exists():
        expected_names.add(WINDOWS_TERMS)
    expected_directories = {"licenses"} if WINDOWS_TERMS in expected_names else set()
    for directory in (output, installed):
        if directory.is_symlink() or not directory.is_dir():
            raise ValueError("notice_payload_missing")
        paths = list(directory.rglob("*"))
        if any(path.is_symlink() or not (path.is_file() or path.is_dir()) for path in paths):
            raise ValueError("notice_payload_invalid")
        files = {path.relative_to(directory).as_posix() for path in paths if path.is_file()}
        directories = {path.relative_to(directory).as_posix() for path in paths if path.is_dir()}
        if files != expected_names or directories != expected_directories:
            raise ValueError("notice_payload_incomplete")
    for name in sorted(expected_names):
        raw = (output / name).read_bytes()
        if not raw or raw != (installed / name).read_bytes():
            raise ValueError("notice_installed_content_changed")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=SYSTEMS)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--reports", type=Path)
    parser.add_argument("--cache", type=Path)
    parser.add_argument("--configuration", type=Path)
    parser.add_argument("--verify", type=Path, metavar="INSTALLED_LEGAL_DIRECTORY")
    args = parser.parse_args()
    output = args.root / "build/distribution-notices" / args.platform
    if args.verify:
        if args.reports or args.cache or args.configuration:
            parser.error("--verify does not generate or stage texts")
        verify(output, args.verify)
        return
    if not args.reports or not args.cache:
        parser.error("generation requires --reports and --cache")
    result = assemble(args.root, args.root / "third_party/distribution-notice-recipes.json",
                      args.platform, args.reports, args.cache, output)
    if args.configuration:
        stage(output, args.configuration)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
