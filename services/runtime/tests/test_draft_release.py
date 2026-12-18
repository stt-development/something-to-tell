"""Draft delivery is opt-in and fail-closed; tests never access GitHub or upload."""
from copy import deepcopy
import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml

from tools import draft_release as release
from tools import start_preview

ROOT = Path(__file__).parents[3]
SHA = "a" * 40


def put(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


@pytest.fixture
def case(tmp_path):
    root = tmp_path / "repo"
    for name in ("package.json", "apps/desktop/src-tauri/tauri.conf.json"):
        put(root / name, {"version": "0.1.0"})
    for name, section in (("pyproject.toml", "project"), ("apps/desktop/src-tauri/Cargo.toml", "package")):
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f'[{section}]\nversion = "0.1.0"\n')
    for name in release.LOCKS:
        (root / name).write_bytes(b"locked\n")
    notices = root / "build/distribution-notices/macos"
    files = {"THIRD_PARTY_NOTICES.md": b"Synthetic test notices\n",
             "DEPENDENCY_SOURCES.md": b"Synthetic exact-version source list\n",
             "licenses/synthetic.txt": b"Synthetic license\r\n"}
    for name, data in files.items():
        path = notices / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    reports = tmp_path / "reports"
    native_input = "b" * 64
    put(reports / "runtime-native-provenance.json", {
        "runtime": {"python": "3.13.17"},
        "files": [{"path": "runtime", "collection_input": {"sha256": native_input}}],
    })
    put(reports / "runtime-notice-evidence.json", {
        "distributions": [{"name": "synthetic", "version": "1.0", "metadata_sha256": "c" * 64}],
        "notice_texts": [{"path": "LICENSE", "sha256": "d" * 64}],
    })
    put(reports / "runtime-build-notices.json", {
        "notice_texts": [{"kind": "build_tool", "relative_path": "COPYING", "sha256": "e" * 64}],
    })
    identity = {
        "runtime": {"python": "3.13.17"}, "native_inputs": [["runtime", native_input]],
        "python_distributions": [["synthetic", "1.0", "c" * 64]],
        "python_notices": [["LICENSE", "d" * 64]],
        "build_notices": [["build_tool", "COPYING", "e" * 64]],
    }
    entry = {
        "source_delivery_reviewed": True,
        "signing": {"mode": "adhoc"},
        "lock_sha256": {name: release.digest(root / name) for name in release.LOCKS},
        "files": {name: hashlib.sha256(data).hexdigest() for name, data in files.items()},
        "build_identity_sha256": hashlib.sha256(json.dumps(identity, sort_keys=True, separators=(",", ":")).encode()).hexdigest(),
    }
    record = {"schema_version": 1, "version": "0.1.0", "distribution_approved": True,
              "preview_signing_approved": True, "platforms": {"macos": entry}}
    review_path = root / "third_party/distribution-review.json"
    put(review_path, record)
    env = {"GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REPOSITORY": "owner/repo",
           "GITHUB_SHA": SHA, "GITHUB_REF": "refs/tags/v0.1.0-preview.1",
           "GITHUB_RUN_ID": "271", "GITHUB_RUN_ATTEMPT": "1",
           "STT_EXPECTED_COMMIT": SHA, "STT_DRAFT_RELEASE_ID": "42"}
    draft = {"id": 42, "tag_name": "v0.1.0-preview.1", "draft": True, "prerelease": True, "assets": []}
    run = {"head_sha": SHA, "event": "push", "head_repository": {"full_name": "owner/repo"},
           "run_number": 2, "run_attempt": 1, "status": "completed", "conclusion": "success"}
    tag = draft["tag_name"]
    source_prefix = f"repos/{release.SOURCE_REPOSITORY}"
    draft["body"] = f"Dependency sources: https://github.com/{release.SOURCE_REPOSITORY}/releases/tag/{tag}"
    state = {"draft": draft, "sha": SHA, "runs": [run], "source_repo": {"private": False},
             "source_release": {"id": 43, "tag_name": tag, "draft": False},
             "source_assets": [
                 {"name": f"SomethingToTellEngine-0.1.0-macos-{name}", "state": "uploaded",
                  "digest": "sha256:" + entry["files"][name]} for name in release.SOURCE_DOCUMENTS
             ]}
    calls = []

    def request(endpoint):
        calls.append(endpoint)
        if endpoint.endswith("/releases/latest"):
            return {"tag_name": "v0.0.9"}
        if "/compare/" in endpoint:
            return {"status": "ahead", "total_commits": 1, "commits": [{"sha": SHA}]}
        if "/pulls?" in endpoint:
            return [{"number": 7, "merged_at": "today", "merge_commit_sha": SHA, "labels": [],
                     "body": "## Release notes\n- Edit dialogue on the map."}]
        if endpoint.endswith("/releases/42"):
            return deepcopy(state["draft"])
        if "/commits/" in endpoint:
            return {"sha": state["sha"]}
        if "/actions/workflows/functional-tests.yml/runs?" in endpoint:
            return {"workflow_runs": deepcopy(state["runs"])}
        if endpoint == source_prefix:
            return deepcopy(state["source_repo"])
        if endpoint == f"{source_prefix}/releases/tags/{state['draft']['tag_name']}":
            return deepcopy(state["source_release"])
        if endpoint.startswith(f"{source_prefix}/releases/43/assets?per_page=100&page="):
            page = int(endpoint.rsplit("=", 1)[-1])
            return deepcopy(state["source_assets"][(page - 1) * 100:page * 100])
        raise AssertionError(endpoint)

    package = tmp_path / "installer.dmg"
    package.write_bytes(b"synthetic package, not an installer")
    return SimpleNamespace(root=root, notices=notices, record=record, review_path=review_path,
                           entry=entry, reports=reports, env=env, state=state, request=request,
                           calls=calls, package=package, output=tmp_path / "assets")


def test_matching_tagged_draft_is_admitted_without_mutating_github(case):
    assert release.gate(case.root, "macos", case.env, case.request)["id"] == 42
    assert len(case.calls) == 6


def test_retry_accepts_only_the_issuing_attempt_from_this_run(case):
    # Reuse the producer output, not the new consumer attempt number.
    case.env["STT_DRAFT_ADMISSION"] = release.admit(case.root, "macos", case.env, case.request)
    retry = {**case.env, "STT_ADMISSION_ATTEMPT": "1", "GITHUB_RUN_ATTEMPT": "3"}
    release.require_admission(case.root, "macos", retry)
    for patch in ({"STT_ADMISSION_ATTEMPT": "2"}, {"GITHUB_RUN_ID": "272"},
                  {"STT_ADMISSION_ATTEMPT": ""}, {"STT_ADMISSION_ATTEMPT": "4"}):
        with pytest.raises(ValueError, match="release_admission_missing_or_changed"):
            release.require_admission(case.root, "macos", {**retry, **patch})


def test_native_admission_is_issued_only_after_live_draft_checks(case):
    with pytest.raises(ValueError, match="release_admission_missing_or_changed"):
        release.require_admission(case.root, "macos", case.env)
    case.state["draft"]["draft"] = False
    with pytest.raises(ValueError, match="release_must_be_matching"):
        release.admit(case.root, "macos", case.env, case.request)
    case.state["draft"]["draft"] = True
    case.env["STT_DRAFT_ADMISSION"] = release.admit(case.root, "macos", case.env, case.request)
    calls = len(case.calls)
    release.require_admission(case.root, "macos", case.env)
    assert len(case.calls) == calls
    with pytest.raises(ValueError, match="release_admission_missing_or_changed"):
        release.require_admission(case.root, "windows", case.env)


@pytest.mark.parametrize("env_patch", [
    {"GITHUB_REPOSITORY": "owner/other"},
    {"GITHUB_SHA": "b" * 40, "STT_EXPECTED_COMMIT": "b" * 40},
    {"GITHUB_REF": "refs/tags/v0.1.0-preview.2"},
    {"STT_DRAFT_RELEASE_ID": "43"},
    {"GITHUB_RUN_ID": "272"},
    {"GITHUB_RUN_ATTEMPT": "2"},
])
def test_native_admission_does_not_transfer_to_another_dispatch(case, env_patch):
    case.env["STT_DRAFT_ADMISSION"] = release.admit(case.root, "macos", case.env, case.request)
    with pytest.raises(ValueError, match="release_admission_missing_or_changed"):
        release.require_admission(case.root, "macos", {**case.env, **env_patch})


@pytest.mark.parametrize("failure,error", [
    ("link", "link_missing"), ("private", "repository_not_public"),
    ("draft", "release_invalid"), ("tag", "release_invalid"),
    ("missing", "assets_missing"), ("digest", "asset_changed"), ("state", "asset_changed"),
])
def test_unavailable_or_unreviewed_companion_blocks_binary_upload(case, failure, error):
    if failure == "link":
        case.state["draft"]["body"] = "Source landing page without the version link."
    elif failure == "private":
        case.state["source_repo"]["private"] = True
    elif failure == "draft":
        case.state["source_release"]["draft"] = True
    elif failure == "tag":
        case.state["source_release"]["tag_name"] = "v0.1.0-preview.2"
    elif failure == "missing":
        case.state["source_assets"].pop()
    else:
        case.state["source_assets"][0][failure] = "wrong"
    commands = []
    with pytest.raises(ValueError, match=f"release_source_{error}"):
        release.upload(case.root, "macos", collected(case), case.env, case.request,
                       lambda args, **kwargs: commands.append(args))
    assert not commands


def test_source_assets_can_span_github_pages(case):
    case.state["source_assets"][:0] = [{"name": f"other-{index}"} for index in range(100)]
    release.gate(case.root, "macos", case.env, case.request)
    assert case.calls[-1].endswith("per_page=100&page=2")


@pytest.mark.parametrize("failure,error", [
    ("non_tag_event", "release_preview_tag_push_required"),
    ("old_main", "release_preview_tag_not_at_main"),
    ("functional", "release_functional_run_not_green"),
    ("source", "release_source_asset_changed"),
    ("duplicate", "release_preview_already_exists"),
    ("unknown", "release_preview_platforms_invalid"),
    ("partial_stable", "release_stable_targets_incomplete"),
])
def test_preview_starter_does_not_create_or_dispatch_when_preflight_fails(case, failure, error):
    env = {**case.env, "GITHUB_EVENT_NAME": "push"}
    if failure == "partial_stable":
        env["GITHUB_REF"] = "refs/tags/v0.1.0"
    if failure == "non_tag_event":
        env["GITHUB_EVENT_NAME"] = "pull_request"
    if failure == "functional":
        case.state["runs"][0]["conclusion"] = "failure"
    if failure == "source":
        case.state["source_assets"][0]["digest"] = "sha256:" + "0" * 64
    if failure == "unknown":
        case.record["platforms"]["unknown"] = case.entry
        put(case.review_path, case.record)

    def request(endpoint):
        if endpoint.endswith("/git/ref/heads/main"):
            return {"object": {"sha": "b" * 40 if failure == "old_main" else SHA}}
        if "/releases?per_page=" in endpoint:
            return [case.state["draft"]] if failure == "duplicate" else []
        return case.request(endpoint)

    writes = []
    with pytest.raises(ValueError, match=error):
        start_preview.start(case.root, env, request, lambda *args: writes.append(args))
    assert not writes


@pytest.mark.parametrize("tag,prerelease", [("v0.1.0", False), ("v0.1.0-preview.1", True)])
def test_tag_starts_only_reviewed_builds_on_the_new_draft(case, tag, prerelease):
    # The same immutable tag and release kind must pass both startup and attachment.
    case.env["GITHUB_REF"] = f"refs/tags/{tag}"
    case.state["draft"].update(tag_name=tag, prerelease=prerelease)
    case.state["source_release"]["tag_name"] = tag
    original = list(case.state["source_assets"])
    for platform in ("windows", "linux"):
        case.record["platforms"][platform] = deepcopy(case.entry)
        case.state["source_assets"].extend(
            {**asset, "name": asset["name"].replace("-macos-", f"-{platform}-")}
            for asset in original
        )
    put(case.review_path, case.record)
    env = {**case.env, "GITHUB_EVENT_NAME": "push"}

    def request(endpoint):
        if endpoint.endswith("/git/ref/heads/main"):
            return {"object": {"sha": SHA}}
        if "/releases?per_page=" in endpoint:
            return []
        return case.request(endpoint)

    writes = []

    def create(endpoint, payload):
        writes.append((endpoint, payload))
        if endpoint.endswith("/releases"):
            return {"id": 123, "tag_name": payload["tag_name"], "draft": True, "prerelease": payload["prerelease"]}

    assert start_preview.start(case.root, env, request, create) == 123
    creation, *dispatches = writes
    assert creation[1]["body"].startswith("## What's new\n\n### Improvements\n\n- Edit dialogue on the map.\n")
    assert creation[1]["draft"] is True
    assert creation[1]["prerelease"] is prerelease
    assert creation[1]["name"] == creation[1]["tag_name"] == tag
    case.state["draft"]["body"] = creation[1]["body"]
    release.gate(case.root, "macos", case.env, case.request)
    assert creation[1]["target_commitish"] == SHA
    assert "Dependency sources: https://github.com/" + release.SOURCE_REPOSITORY in creation[1]["body"]
    assert "Ubuntu Desktop 26.10" in creation[1]["body"]
    assert [endpoint.rsplit("/", 2)[-2] for endpoint, _ in dispatches] == [
        "linux-candidate.yml", "macos-candidate.yml", "windows-candidate.yml"
    ]
    assert all(payload == {"ref": case.state["draft"]["tag_name"],
                          "inputs": {"draft_release_id": "123", "expected_commit": SHA}}
               for _, payload in dispatches)


@pytest.mark.parametrize("key,value", [("GITHUB_EVENT_NAME", "pull_request"),
    ("GITHUB_REPOSITORY", "owner/repo/escape"), ("GITHUB_SHA", "b" * 40),
    ("STT_EXPECTED_COMMIT", "main"), ("STT_DRAFT_RELEASE_ID", "42; echo unsafe")])
def test_unapproved_dispatch_never_queries_or_uploads(case, key, value):
    case.env[key] = value
    with pytest.raises(ValueError, match="release_dispatch_invalid"):
        release.gate(case.root, "macos", case.env, case.request)
    assert not case.calls


@pytest.mark.parametrize("key,value", [("draft", False), ("prerelease", False),
    ("id", 43), ("tag_name", "v0.2.0"), ("tag_name", "main")])
def test_nonmatching_or_published_release_is_rejected(case, key, value):
    case.state["draft"][key] = value
    with pytest.raises(ValueError, match="release_must_be_matching"):
        release.gate(case.root, "macos", case.env, case.request)


def test_dispatch_branch_and_moved_tag_are_rejected(case):
    case.env["GITHUB_REF"] = "refs/heads/main"
    with pytest.raises(ValueError, match="release_must_be_matching"):
        release.gate(case.root, "macos", case.env, case.request)
    case.env["GITHUB_REF"] = "refs/tags/v0.1.0-preview.1"
    case.state["sha"] = "b" * 40
    with pytest.raises(ValueError, match="release_tag_moved"):
        release.gate(case.root, "macos", case.env, case.request)


@pytest.mark.parametrize("mutation", ["missing", "foreign", "pr", "pending", "failed", "newer_failed"])
def test_only_latest_exact_commit_functional_success_is_accepted(case, mutation):
    run = case.state["runs"][0]
    if mutation == "missing":
        case.state["runs"] = []
    elif mutation == "foreign":
        run["head_repository"]["full_name"] = "foreign/repo"
    elif mutation == "pr":
        run["event"] = "pull_request"
    elif mutation == "pending":
        run["status"] = "in_progress"
    elif mutation == "failed":
        run["conclusion"] = "failure"
    else:
        case.state["runs"].append({**run, "run_attempt": 2, "conclusion": "failure"})
    with pytest.raises(ValueError, match="release_functional_run"):
        release.gate(case.root, "macos", case.env, case.request)


def test_absent_real_review_blocks_before_network(case):
    case.review_path.unlink()
    with pytest.raises(ValueError, match="release_review_missing"):
        release.gate(case.root, "macos", case.env, case.request)
    assert not case.calls


@pytest.mark.parametrize("key", ["distribution_approved", "preview_signing_approved"])
def test_license_and_signing_approval_are_independent_gates(case, key):
    case.record[key] = False
    put(case.review_path, case.record)
    with pytest.raises(ValueError, match="release_review_not_approved"):
        release.review(case.root, "macos")


def test_version_lock_and_platform_drift_are_rejected(case):
    (case.root / "uv.lock").write_bytes(b"changed\r\n")
    with pytest.raises(ValueError, match="release_review_lock_changed"):
        release.review(case.root, "macos")
    with pytest.raises(ValueError, match="release_platform_review_missing"):
        release.review(case.root, "windows")
    put(case.root / "package.json", {"version": "0.2.0"})
    with pytest.raises(ValueError, match="release_version_mismatch"):
        release.version(case.root)


@pytest.mark.parametrize("name", ["../secret", "/absolute", "licenses/../secret", "licenses\\secret", "C:/secret", "runtime.exe"])
def test_review_cannot_copy_arbitrary_workspace_files(case, name):
    case.entry["files"][name] = "a" * 64
    put(case.review_path, case.record)
    with pytest.raises(ValueError, match="release_notice_path_invalid"):
        release.review(case.root, "macos")


def test_notice_staging_keeps_runtime_and_verifies_complete_text_bytes(case, tmp_path):
    config = tmp_path / "config.json"
    put(config, {"bundle": {"resources": {"/candidate/runtime/": "runtime/"}}})
    release.stage(case.root, "macos", config)
    resources = json.loads(config.read_text())["bundle"]["resources"]
    assert resources["/candidate/runtime/"] == "runtime/"
    assert resources[case.notices.as_posix() + "/"] == "licenses/"
    assert (case.notices / "licenses/synthetic.txt").read_bytes().endswith(b"\r\n")
    (case.notices / "extra.txt").write_bytes(b"unreviewed")
    with pytest.raises(ValueError, match="release_notice_content_changed"):
        release.verify_notices(case.notices, case.entry)


def test_notice_symlinks_empty_or_changed_text_are_not_accepted(case):
    path = case.notices / "licenses/synthetic.txt"
    path.write_bytes(b"")
    with pytest.raises(ValueError, match="release_notice_empty"):
        release.verify_notices(case.notices, case.entry)
    path.unlink()
    path.symlink_to(case.package)
    with pytest.raises(ValueError, match="release_notice_file_invalid"):
        release.verify_notices(case.notices, case.entry)


def test_existing_reports_bind_native_and_vendor_inputs_before_collection(case):
    release.verify_build(case.reports, case.entry, "macos")
    path = case.reports / "runtime-native-provenance.json"
    native = json.loads(path.read_text())
    native["files"][0]["collection_input"]["sha256"] = "f" * 64
    put(path, native)
    with pytest.raises(ValueError, match="release_build_inputs_changed"):
        release.verify_build(case.reports, case.entry, "macos")
    native["files"][0].pop("collection_input")
    put(path, native)
    with pytest.raises(ValueError, match="release_native_input_unidentified"):
        release.verify_build(case.reports, case.entry, "macos")


def collected(case):
    release.collect(case.root, "macos", case.output, [case.package], case.notices, case.reports)
    return case.output


def test_collection_and_upload_keep_platform_names_checksums_and_draft(case):
    output = collected(case)
    commands = []
    release.upload(case.root, "macos", output, case.env, case.request,
                   lambda args, **kwargs: commands.append(args))
    assert len(commands) == 2
    assert all(command[:3] == ["gh", "release", "upload"] for command in commands)
    assert all("--clobber" not in command for command in commands)
    assert all(command[-2:] == ["--repo", "owner/repo"] for command in commands)
    assert all("macos" in Path(command[4]).name for command in commands)
    assert len(case.calls) == 18  # Before each file and once after the final upload.
    sums = (output / "SHA256SUMS-macos.txt").read_text()
    assert "licenses/" not in sums  # Every listed file is a public downloadable asset.
    assert "DEPENDENCY_SOURCES.md" not in sums
    assert case.state["draft"]["draft"] is True


@pytest.mark.parametrize("mutation", ["package", "notice", "extra", "symlink", "existing", "published"])
def test_invalid_or_preexisting_assets_never_overwrite_or_publish(case, mutation):
    output = collected(case)
    package = next(output.glob("*.dmg"))
    if mutation == "package":
        package.write_bytes(b"changed")
    elif mutation == "notice":
        (output / "licenses/DEPENDENCY_SOURCES.md").write_bytes(b"changed")
    elif mutation == "extra":
        (output / "secret.txt").write_bytes(b"not allowed")
    elif mutation == "symlink":
        package.unlink()
        package.symlink_to(case.package)
    elif mutation == "existing":
        case.state["draft"]["assets"] = [{"name": package.name}]
    else:
        case.state["draft"]["draft"] = False
    commands = []
    with pytest.raises(ValueError, match="release_"):
        release.upload(case.root, "macos", output, case.env, case.request,
                       lambda args, **kwargs: commands.append(args))
    assert not commands


def test_linux_identity_preserves_library_ownership_not_directory_order(case):
    listing = case.reports / "appimage-library-packages.txt"

    def identity(first, second, count=2):
        listing.write_text(f"header\nlibrary: {first}\nlibrary: {second}\nlibrary_entries: {count}\n")
        return release.build_identity(case.reports, "linux")

    a, b = "a.so\n  candidate-package: A", "b.so\n  candidate-package: B"
    assert identity(a, b) == identity(b, a)
    assert identity(a, b) != identity(a.replace("A", "B"), b.replace("B", "A"))
    with pytest.raises(ValueError, match="release_library_listing_incomplete"):
        identity(a, b, 3)


def test_draft_is_rechecked_between_files(case):
    output = collected(case)
    commands = []

    def send(args, **kwargs):
        commands.append(args)
        case.state["sha"] = "b" * 40

    with pytest.raises(ValueError, match="release_tag_moved"):
        release.upload(case.root, "macos", output, case.env, case.request, send)
    assert len(commands) == 1


@pytest.mark.parametrize("platform", release.PLATFORMS)
def test_pr_jobs_never_receive_release_write_or_upload_packages(platform):
    workflow = yaml.load((ROOT / f".github/workflows/{platform}-candidate.yml").read_text(), Loader=yaml.BaseLoader)
    build = workflow["jobs"][f"{platform}-candidate"]
    attach = workflow["jobs"]["attach-draft"]
    assert build["permissions"] == {"contents": "read", "actions": "read"}
    assert attach["permissions"] == {"contents": "write", "actions": "read"}
    guard = "github.event_name == 'workflow_dispatch' && inputs.draft_release_id != ''"
    assert attach["if"] == guard
    assert attach["needs"] == f"{platform}-candidate"
    uploads = [s for s in build["steps"] if s.get("uses") == "actions/upload-artifact@v4"]
    packages = next(s for s in uploads if s.get("if") == guard)
    assert packages["with"]["retention-days"] == "1"
    assert packages["with"]["if-no-files-found"] == "error"
    assert "github.run_id" in packages["with"]["name"] and "github.run_attempt" in packages["with"]["name"]
    download = next(s for s in attach["steps"] if s.get("uses") == "actions/download-artifact@v4")
    assert download["with"]["name"] == packages["with"]["name"].replace(
        "github.run_attempt", f"needs.{platform}-candidate.outputs.package_attempt")
    scripts = "\n".join(s.get("run", "") for s in build["steps"])
    admit = workflow["jobs"]["admit-draft"]
    assert admit["permissions"] == {"contents": "write", "actions": "read"}
    assert admit["if"] == "github.event_name == 'workflow_dispatch' && (inputs.draft_release_id != '' || inputs.expected_commit != '')"
    assert admit["steps"][0]["with"]["persist-credentials"] == "false"
    assert f"draft_release.py admit {platform}" in admit["steps"][1]["run"]
    assert "secrets." not in str(admit)
    assert build["needs"] == "admit-draft"
    assert "needs.admit-draft.result == 'success'" in build["if"]
    assert "needs.admit-draft.result == 'skipped'" in build["if"]
    assert "inputs.draft_release_id == '' && inputs.expected_commit == ''" in build["if"]
    assert build["env"]["STT_DRAFT_ADMISSION"] == "${{ needs.admit-draft.outputs.admission }}"
    assert all("GH_TOKEN" not in s.get("env", {}) for s in build["steps"])
    assert "draft_release.py gate" not in scripts
    assert scripts.index(f"distribution_notices.py {platform} --reports") < scripts.index("tauri.js build" if platform == "windows" else "tauri build")
    assert f"draft_release.py collect {platform}" in scripts
    assert "gh release create" not in str(workflow) and "gh release edit" not in str(workflow)
    assert "pull_request_target" not in workflow["on"]


def test_windows_delivery_requires_bound_native_signature_and_gpg_assets(case, monkeypatch):
    from tools import preview_signing

    put(case.reports / "package-verification.json", {
        "webview_install_mode": "downloadBootstrapper",
    })
    case.entry["build_identity_sha256"] = release.build_identity(case.reports, "windows")
    case.entry["signing"] = {"mode": release.SIGNING["windows"], "gpg_fingerprint": "A" * 40,
                             "certificate_sha256": hashlib.sha256(b"synthetic certificate").hexdigest()}
    case.record["platforms"] = {"windows": case.entry}
    for asset in case.state["source_assets"]:
        asset["name"] = asset["name"].replace("-macos-", "-windows-")
    put(case.review_path, case.record)
    installer = case.package.with_suffix(".exe")
    installer.write_bytes(b"synthetic signed installer")
    material = case.root / "build/preview-signing"
    material.mkdir(parents=True)
    (material / "windows.cer").write_bytes(b"synthetic certificate")
    put(material / "windows-signature.json", {
        "schema_version": 1, "certificate_sha256": case.entry["signing"]["certificate_sha256"],
        "package_sha256": release.digest(installer), "self_signed": True,
        "signature_valid": True, "timestamped": False,
    })
    release.collect(case.root, "windows", case.output, [installer], case.notices, case.reports)
    release.verify_assets(case.root, "windows", case.output, signed=False)
    with pytest.raises(ValueError, match="release_asset_set_invalid"):
        release.verify_assets(case.root, "windows", case.output)
    (case.output / "PREVIEW-SIGNING-KEY-windows.asc").write_bytes(b"synthetic public key")
    release.write_sums(case.output, "windows")
    (case.output / "SHA256SUMS-windows.txt.asc").write_bytes(b"synthetic detached signature")
    verified = []
    monkeypatch.setattr(preview_signing, "verify_gpg", lambda directory, platform, fingerprint: verified.append((platform, fingerprint)))
    uploads = []
    release.upload(case.root, "windows", case.output, case.env, case.request,
                   lambda argv, **kwargs: uploads.append(Path(argv[4]).name))
    assert verified == [("windows", "A" * 40)]
    assert set(uploads) == {
        "SomethingToTellEngine-0.1.0-windows.exe", "SomethingToTellEngine-0.1.0-windows.cer",
        "PREVIEW-SIGNING-KEY-windows.asc", "SHA256SUMS-windows.txt", "SHA256SUMS-windows.txt.asc",
    }
    (case.output / "SomethingToTellEngine-0.1.0-windows.exe").write_bytes(b"modified after native signing")
    uploads.clear()
    with pytest.raises(ValueError, match="release_authenticode_evidence_changed"):
        release.upload(case.root, "windows", case.output, case.env, case.request,
                       lambda *args, **kwargs: uploads.append(args))
    assert not uploads


def test_windows_webview_mode_is_required_and_bound_to_review(case):
    path = case.reports / "package-verification.json"
    mode = {"webview_install_mode": "downloadBootstrapper"}
    put(path, mode)
    entry = {"build_identity_sha256": release.build_identity(case.reports, "windows")}
    release.verify_build(case.reports, entry, "windows")
    assert entry["build_identity_sha256"] != release.build_identity(case.reports, "macos")
    for record in ({}, {"webview_install_mode": "offlineInstaller"}, {**mode, "webview2_installer": {}}):
        put(path, record)
        with pytest.raises(ValueError, match="release_webview2_install_mode_invalid"):
            release.verify_build(case.reports, entry, "windows")


def test_required_sources_are_staged_for_companion_only_and_must_match(case):
    data = b"synthetic corresponding source, not a supplier archive"
    recipe = {"name": "fixture-1.0.tar.xz", "url": "https://example.org/fixture-1.0.tar.xz",
              "sha256": hashlib.sha256(data).hexdigest(), "component": "fixture 1.0",
              "obligation": "Synthetic required corresponding source and patches"}
    case.entry["required_sources"] = [recipe]
    put(case.review_path, case.record)
    requests = []
    companion = case.output.with_name("companion")
    release.collect_sources(case.root, "macos", companion, case.notices,
                            fetch=lambda url: requests.append(url) or data)
    name = "SomethingToTellEngine-0.1.0-macos-SOURCE-fixture-1.0.tar.xz"
    assert requests == [recipe["url"]]
    assert (companion / name).read_bytes() == data
    notices = {asset["name"] for asset in case.state["source_assets"]}
    assert {path.name for path in companion.iterdir()} == notices | {name}
    output = collected(case)
    assert set(release.verify_assets(case.root, "macos", output)) == {
        "SomethingToTellEngine-0.1.0-macos.dmg", "SHA256SUMS-macos.txt"}
    assert not list(output.rglob("*.tar.xz"))
    with pytest.raises(ValueError, match="release_source_assets_missing"):
        release.gate(case.root, "macos", case.env, case.request)
    asset = {"name": name, "state": "uploaded", "digest": "sha256:" + recipe["sha256"]}
    case.state["source_assets"].append(asset)
    release.gate(case.root, "macos", case.env, case.request)
    asset["digest"] = "sha256:" + "0" * 64
    with pytest.raises(ValueError, match="release_source_asset_changed"):
        release.gate(case.root, "macos", case.env, case.request)


@pytest.mark.parametrize("mutation", ["path", "url", "sha", "purpose", "duplicate", "type"])
def test_unreviewed_or_unsafe_source_recipes_fail_before_fetch(case, mutation):
    item = {"name": "fixture.tar.xz", "url": "https://example.org/fixture.tar.xz",
            "sha256": "1" * 64, "component": "fixture", "obligation": "required source"}
    sources = [item]
    if mutation == "path":
        item["name"] = "../secret"
    elif mutation == "url":
        item["url"] = "http://example.org/source"
    elif mutation == "sha":
        item["sha256"] = ""
    elif mutation == "purpose":
        item["obligation"] = " "
    elif mutation == "duplicate":
        sources.append(item.copy())
    else:
        sources = {}
    case.entry["required_sources"] = sources
    put(case.review_path, case.record)
    with pytest.raises(ValueError, match="release_source_recipe|notice_url_invalid"):
        release.review(case.root, "macos")


def test_changed_source_download_never_becomes_a_deliverable(case):
    case.entry["required_sources"] = [{"name": "fixture.tar.xz", "url": "https://example.org/source",
                                       "sha256": "1" * 64, "component": "fixture", "obligation": "required source"}]
    put(case.review_path, case.record)
    with pytest.raises(ValueError, match="notice_input_changed"):
        release.collect_sources(case.root, "macos", case.output, case.notices,
                                fetch=lambda url: b"unexpected source bytes")
    assert not list(case.output.glob("*-SOURCE-*"))
