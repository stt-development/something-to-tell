"""Attach verified packages to an existing tagged draft; never create or publish it."""
from __future__ import annotations

try:
    from . import update_package, update_feed
except ImportError:
    import update_package, update_feed

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tomllib
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
# The deb is a CI probe only; only the AppImage is admitted for Linux delivery.
PLATFORMS = {"linux": ("AppImage",), "macos": ("dmg",), "windows": ("exe",)}
LOCKS = ("uv.lock", "pnpm-lock.yaml", "apps/desktop/src-tauri/Cargo.lock")
SOURCE_REPOSITORY = "stt-development/something-to-tell-dependency-sources"
SOURCE_DOCUMENTS = ("THIRD_PARTY_NOTICES.md", "DEPENDENCY_SOURCES.md")
SIGNING = {"linux": "gpg-checksums", "macos": "adhoc",
           "windows": "self-signed-authenticode+gpg-checksums"}


def signing_review(entry: dict, platform: str) -> dict:
    signing = entry.get("signing", {})
    if signing.get("mode") != SIGNING[platform]:
        raise ValueError("release_signing_policy_mismatch")
    if platform != "macos" and not re.fullmatch(r"(?:[A-F0-9]{40}|[A-F0-9]{64})", signing.get("gpg_fingerprint", "")):
        raise ValueError("release_gpg_identity_missing")
    if platform == "windows" and not re.fullmatch(r"[a-f0-9]{64}", signing.get("certificate_sha256", "")):
        raise ValueError("release_certificate_identity_missing")
    return signing


def evidence_names(platform: str) -> tuple[str, ...]:
    names = ("runtime-native-provenance.json", "runtime-notice-evidence.json", "runtime-build-notices.json")
    extra = {"linux": ("appimage-library-packages.txt",), "windows": ("package-verification.json",)}
    return names + extra.get(platform, ())


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def source_assets(entry: dict, stem: str) -> dict[str, dict]:
    """Only individually reviewed mandatory sources, never a dependency mega-archive."""
    try:
        from .distribution_notices import public_url
    except ImportError:
        from distribution_notices import public_url
    sources = entry.get("required_sources", [])
    if not isinstance(sources, list):
        raise ValueError("release_source_recipe_invalid")
    assets = {}
    for item in sources:
        if (not isinstance(item, dict) or set(item) != {"name", "url", "sha256", "component", "obligation"}
                or not isinstance(item["name"], str)
                or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,159}", item["name"])
                or not isinstance(item["sha256"], str) or not re.fullmatch(r"[a-f0-9]{64}", item["sha256"])
                or any(not isinstance(item[key], str) or not item[key].strip()
                       for key in ("component", "obligation", "url"))):
            raise ValueError("release_source_recipe_invalid")
        public_url(item["url"])
        name = f"{stem}-SOURCE-{item['name']}"
        if name in assets:
            raise ValueError("release_source_recipe_duplicate")
        assets[name] = item
    return assets


def version(root: Path) -> str:
    values = {
        json.loads((root / "package.json").read_text())["version"],
        json.loads((root / "apps/desktop/src-tauri/tauri.conf.json").read_text())["version"],
        tomllib.loads((root / "pyproject.toml").read_text())["project"]["version"],
        tomllib.loads((root / "apps/desktop/src-tauri/Cargo.toml").read_text())["package"]["version"],
    }
    if len(values) != 1 or not re.fullmatch(r"\d+\.\d+\.\d+", next(iter(values))):
        raise ValueError("release_version_mismatch")
    return values.pop()


def approved_review(root: Path) -> dict:
    """An absent/unapproved review is a blocker, never an empty notice fallback."""
    path = root / "third_party/distribution-review.json"
    if not path.is_file() or path.is_symlink():
        raise ValueError("release_review_missing")
    record = json.loads(path.read_text())
    if (record.get("schema_version") != 1 or record.get("version") != version(root)
            or record.get("distribution_approved") is not True
            or record.get("preview_signing_approved") is not True):
        raise ValueError("release_review_not_approved")
    return record


def review(root: Path, platform: str) -> dict:
    record = approved_review(root)
    entry = record.get("platforms", {}).get(platform)
    if not isinstance(entry, dict) or entry.get("source_delivery_reviewed") is not True:
        raise ValueError("release_platform_review_missing")
    # Keep exact checkout bytes, including Windows CRLF, in each platform receipt.
    if entry.get("lock_sha256") != {name: digest(root / name) for name in LOCKS}:
        raise ValueError("release_review_lock_changed")
    files = entry.get("files", {})
    if not isinstance(files, dict) or not {"THIRD_PARTY_NOTICES.md", "DEPENDENCY_SOURCES.md"} <= files.keys():
        raise ValueError("release_notices_incomplete")
    for name, sha in files.items():
        if (not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]*", name)
                or any(part in ("", ".", "..") for part in name.split("/"))
                or name.startswith("/") or ":" in name
                or (name not in ("THIRD_PARTY_NOTICES.md", "DEPENDENCY_SOURCES.md")
                    and not name.startswith("licenses/"))
                or not isinstance(sha, str) or not re.fullmatch(r"[a-f0-9]{64}", sha)):
            raise ValueError("release_notice_path_invalid")
    signing_review(entry, platform)
    source_assets(entry, f"SomethingToTellEngine-{version(root)}-{platform}")
    return entry


def build_identity(reports: Path, platform: str) -> str:
    """Use the same stable input fingerprint for review preparation and verification."""
    native = json.loads((reports / "runtime-native-provenance.json").read_text())
    python = json.loads((reports / "runtime-notice-evidence.json").read_text())
    build = json.loads((reports / "runtime-build-notices.json").read_text())
    inputs = []
    for item in native["files"]:
        sha = item.get("collection_input", {}).get("sha256")
        if not isinstance(sha, str) or not re.fullmatch(r"[a-f0-9]{64}", sha):
            raise ValueError("release_native_input_unidentified")
        inputs.append((item["path"], sha))
    identity = {
        "runtime": native["runtime"],
        "native_inputs": sorted(inputs),
        "python_distributions": sorted((p["name"], p["version"], p["metadata_sha256"]) for p in python["distributions"]),
        "python_notices": sorted((p["path"], p["sha256"]) for p in python["notice_texts"]),
        "build_notices": sorted((p["kind"], p["relative_path"], p["sha256"]) for p in build["notice_texts"]),
    }
    if platform == "linux":
        # find emits filesystem order. Keep each library bound to all its owners.
        listing = (reports / "appimage-library-packages.txt").read_bytes()
        header, *records = listing.split(b"\nlibrary: ")
        if not records or not records[-1].endswith(f"\nlibrary_entries: {len(records)}\n".encode()):
            raise ValueError("release_library_listing_incomplete")
        records[-1] = records[-1].rsplit(b"\nlibrary_entries: ", 1)[0]
        canonical = b"\nlibrary: ".join([header, *sorted(records)])
        identity["appimage_library_listing_sha256"] = hashlib.sha256(canonical).hexdigest()
    if platform == "windows":
        record = json.loads((reports / "package-verification.json").read_text(encoding="utf-8-sig"))
        # An earlier offline report is not evidence for the on-demand installer.
        if record.get("webview_install_mode") != "downloadBootstrapper" or "webview2_installer" in record:
            raise ValueError("release_webview2_install_mode_invalid")
        identity["webview_install_mode"] = record["webview_install_mode"]
    return hashlib.sha256(json.dumps(identity, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def verify_build(reports: Path, entry: dict, platform: str) -> None:
    """Compare current inputs to the reviewed fingerprint, never infer approval."""
    if build_identity(reports, platform) != entry.get("build_identity_sha256"):
        raise ValueError("release_build_inputs_changed")


def verify_notices(directory: Path, entry: dict) -> None:
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("release_notice_directory_missing")
    actual = {}
    for path in directory.rglob("*"):
        if path.is_symlink() or not (path.is_file() or path.is_dir()):
            raise ValueError("release_notice_file_invalid")
        if path.is_file():
            if not path.stat().st_size:
                raise ValueError("release_notice_empty")
            actual[path.relative_to(directory).as_posix()] = digest(path)
    if actual != entry["files"]:
        raise ValueError("release_notice_content_changed")


def api(endpoint: str):
    companion = f"repos/{SOURCE_REPOSITORY}"
    if endpoint == companion or endpoint.startswith(companion + "/"):
        # A repository-scoped Actions token must not be needed to read the public sources.
        request = Request(f"https://api.github.com/{endpoint}", headers={"Accept": "application/vnd.github+json"})
        with urlopen(request, timeout=20) as response:
            return json.load(response)
    # gh owns token handling; never interpolate user input into a shell command.
    result = subprocess.run(["gh", "api", endpoint], check=True, stdout=subprocess.PIPE, text=True)
    return json.loads(result.stdout)


def verify_source_release(tag: str, stem: str, entry: dict, body: str, request) -> None:
    """Require public, version-matched source downloads before any binary upload."""
    url = f"https://github.com/{SOURCE_REPOSITORY}/releases/tag/{tag}"
    if not isinstance(body, str) or f"Dependency sources: {url}" not in body.splitlines():
        raise ValueError("release_source_link_missing")
    prefix = f"repos/{SOURCE_REPOSITORY}"
    if request(prefix).get("private") is not False:
        raise ValueError("release_source_repository_not_public")
    release = request(f"{prefix}/releases/tags/{tag}")
    release_id = release.get("id")
    if (release.get("tag_name") != tag or release.get("draft") is not False
            or type(release_id) is not int or release_id <= 0):
        raise ValueError("release_source_release_invalid")
    expected = {name: item["sha256"] for name, item in source_assets(entry, stem).items()}
    expected.update({f"{stem}-{name}": entry["files"][name] for name in SOURCE_DOCUMENTS})
    # GitHub's release asset endpoint supplies the SHA-256 of the uploaded bytes.
    page = 1
    while True:
        assets = request(f"{prefix}/releases/{release_id}/assets?per_page=100&page={page}")
        for asset in assets:
            name = asset.get("name")
            if name in expected:
                if asset.get("state") != "uploaded" or asset.get("digest") != "sha256:" + expected[name]:
                    raise ValueError("release_source_asset_changed")
                del expected[name]
        if not expected:
            return
        if len(assets) < 100:
            raise ValueError("release_source_assets_missing")
        page += 1


def dispatch_context(root: Path, env: dict) -> tuple[str, str, str, str]:
    repository = env.get("GITHUB_REPOSITORY", "")
    commit = env.get("STT_EXPECTED_COMMIT", "")
    release_id = env.get("STT_DRAFT_RELEASE_ID", "")
    if (env.get("GITHUB_EVENT_NAME") != "workflow_dispatch"
            or not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository)
            or not re.fullmatch(r"[a-f0-9]{40}", commit)
            or not re.fullmatch(r"[1-9][0-9]*", release_id)
            or commit != env.get("GITHUB_SHA")):
        raise ValueError("release_dispatch_invalid")
    expected = re.escape("refs/tags/v" + version(root))
    ref = env.get("GITHUB_REF", "")
    if not re.fullmatch(expected + r"(?:-(?:alpha|beta|rc|preview)\.[0-9]+)?", ref):
        raise ValueError("release_must_be_matching_tagged_preview_draft")
    return repository, commit, release_id, ref.removeprefix("refs/tags/")


def gate(root: Path, platform: str, env: dict, request=api) -> dict:
    entry = review(root, platform)
    repository, commit, release_id, tag = dispatch_context(root, env)
    prefix = f"repos/{repository}"
    release = request(f"{prefix}/releases/{release_id}")
    if (release.get("id") != int(release_id) or release.get("draft") is not True
            or release.get("prerelease") is not ("-" in tag)
            or release.get("tag_name") != tag):
        raise ValueError("release_must_be_matching_tagged_preview_draft")
    if request(f"{prefix}/commits/{tag}").get("sha") != commit:
        raise ValueError("release_tag_moved")
    require_functional(repository, commit, request)
    verify_source_release(tag, f"SomethingToTellEngine-{version(root)}-{platform}", entry, release.get("body"), request)
    return release


def require_functional(repository: str, commit: str, request=api) -> None:
    # A PR merge check or an older green run cannot substitute for this commit.
    prefix = f"repos/{repository}"
    runs = request(f"{prefix}/actions/workflows/functional-tests.yml/runs?head_sha={commit}&per_page=100")
    eligible = [run for run in runs.get("workflow_runs", [])
                if run.get("head_sha") == commit
                and run.get("event") in ("push", "workflow_dispatch")
                and run.get("head_repository", {}).get("full_name") == repository]
    if not eligible:
        raise ValueError("release_functional_run_missing")
    latest = max(eligible, key=lambda run: (run["run_number"], run["run_attempt"]))
    if latest.get("status") != "completed" or latest.get("conclusion") != "success":
        raise ValueError("release_functional_run_not_green")


def admission_id(root: Path, platform: str, env: dict) -> str:
    run = tuple(env.get(name, "") for name in ("GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT"))
    if any(not re.fullmatch(r"[1-9][0-9]*", value) for value in run):
        raise ValueError("release_admission_run_missing")
    identity = (platform, *dispatch_context(root, env), *run)
    return hashlib.sha256(json.dumps(identity, separators=(",", ":")).encode()).hexdigest()


def admit(root: Path, platform: str, env: dict, request=api) -> str:
    gate(root, platform, env, request)
    return admission_id(root, platform, env)


def require_admission(root: Path, platform: str, env: dict) -> None:
    # The privileged job supplies this binding via needs; the native job has no
    # token that can read draft releases. Uploads still revalidate against GitHub.
    if env.get("STT_DRAFT_ADMISSION") != admission_id(root, platform, env):
        raise ValueError("release_admission_missing_or_changed")


def stage(root: Path, platform: str, configuration: Path) -> None:
    entry = review(root, platform)
    notices = root / "build/distribution-notices" / platform
    verify_notices(notices, entry)
    config = json.loads(configuration.read_text())
    resources = config["bundle"].setdefault("resources", {})
    if not isinstance(resources, dict) or "licenses/" in resources.values():
        raise ValueError("release_notice_resource_conflict")
    resources[notices.as_posix() + "/"] = "licenses/"
    configuration.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8", newline="\n")


def collect_sources(root: Path, platform: str, destination: Path, notices: Path, *, fetch=None) -> None:
    """Prepare local files for the companion release, without contacting GitHub."""
    entry = review(root, platform)
    verify_notices(notices, entry)
    stem = f"SomethingToTellEngine-{version(root)}-{platform}"
    try:
        from .distribution_notices import input_bytes, download
    except ImportError:
        from distribution_notices import input_bytes, download
    destination.mkdir(parents=True, exist_ok=False)
    for name, item in source_assets(entry, stem).items():
        data = input_bytes({"url": item["url"], "sha256": item["sha256"]},
                           root / "build/required-source-cache", fetch or download)
        (destination / name).write_bytes(data)
    for name in SOURCE_DOCUMENTS:
        shutil.copyfile(notices / name, destination / f"{stem}-{name}")


def collect(root: Path, platform: str, destination: Path, packages: list[Path], installed: Path, reports: Path) -> None:
    entry = review(root, platform)
    verify_build(reports, entry, platform)
    verify_notices(installed, entry)
    extensions = PLATFORMS[platform]
    if (len(packages) != len(extensions)
            or sorted(path.suffix[1:] for path in packages) != sorted(extensions)
            or any(path.is_symlink() or not path.is_file() or not path.stat().st_size for path in packages)):
        raise ValueError("release_package_set_invalid")
    destination.mkdir(parents=True, exist_ok=False)
    # Carry the exact reviewed legal payload into the upload job as well as the
    # installer; it is checked again there, not trusted from an artifact manifest.
    shutil.copytree(installed, destination / "licenses")
    (destination / "build-evidence").mkdir()
    for name in evidence_names(platform):
        shutil.copyfile(reports / name, destination / "build-evidence" / name)
    stem = f"SomethingToTellEngine-{version(root)}-{platform}"
    for path in packages:
        shutil.copyfile(path, destination / f"{stem}.{path.suffix[1:]}")
    if platform == "windows":
        material = root / "build/preview-signing"
        shutil.copyfile(material / "windows.cer", destination / f"{stem}.cer")
        shutil.copyfile(material / "windows-signature.json", destination / "build-evidence/windows-signature.json")
        verify_authenticode(destination, stem, entry)
    write_sums(destination, platform)


def write_sums(directory: Path, platform: str) -> None:
    excluded = {f"SHA256SUMS-{platform}.txt", f"SHA256SUMS-{platform}.txt.asc"}
    files = sorted(path for path in directory.iterdir() if path.is_file() and path.name not in excluded)
    text = "".join(f"{digest(path)}  {path.relative_to(directory).as_posix()}\n" for path in files)
    (directory / f"SHA256SUMS-{platform}.txt").write_text(text, encoding="utf-8", newline="\n")


def verify_authenticode(directory: Path, stem: str, entry: dict) -> None:
    """Bind the native Windows verification receipt to the exact shipped bytes.

    The receipt comes from the same protected native job, never user input. The
    Linux attachment job does not pretend to run Windows trust verification.
    """
    sha = entry["signing"]["certificate_sha256"]
    receipt = json.loads((directory / "build-evidence/windows-signature.json").read_bytes())
    if (digest(directory / f"{stem}.cer") != sha or receipt != {
            "schema_version": 1, "certificate_sha256": sha,
            "package_sha256": digest(directory / f"{stem}.exe"),
            "self_signed": True, "signature_valid": True, "timestamped": False}):
        raise ValueError("release_authenticode_evidence_changed")


def package_names(platform: str, number: str, *, signed: bool, stable: bool) -> list[str]:
    """The same checksum members drive native verification and feed assembly."""
    stem = f"SomethingToTellEngine-{number}-{platform}"
    names = [f"{stem}.{extension}" for extension in PLATFORMS[platform]]
    if stable:
        payload = update_package.name(platform, number)
        if platform == "macos":
            names.append(payload)
        names.append(payload + ".sig")
    if platform == "windows":
        names.append(f"{stem}.cer")
    if signed and platform != "macos":
        names.append(f"PREVIEW-SIGNING-KEY-{platform}.asc")
    return names


def stable_assets(number: str) -> dict[str, set[str]]:
    groups = {}
    for platform in PLATFORMS:
        sums = f"SHA256SUMS-{platform}.txt"
        groups[platform] = set(package_names(platform, number, signed=True, stable=True)) | {sums}
        if platform != "macos":
            groups[platform].add(sums + ".asc")
    return groups


def verify_assets(root: Path, platform: str, directory: Path, *, signed=True, stable=False) -> list[str]:
    entry = review(root, platform)
    verify_notices(directory / "licenses", entry)
    verify_build(directory / "build-evidence", entry, platform)
    stem = f"SomethingToTellEngine-{version(root)}-{platform}"
    names = package_names(platform, version(root), signed=signed, stable=stable)
    if stable:
        payload = update_package.name(platform, version(root))
        update_package.verify(directory / payload, version(root), update_package.pinned_key(root))
    evidence = list(evidence_names(platform))
    if platform == "windows":
        evidence.append("windows-signature.json")
        verify_authenticode(directory, stem, entry)
    sums = f"SHA256SUMS-{platform}.txt"
    expected = set(names + [sums] + ["licenses/" + name for name in entry["files"]])
    expected.update("build-evidence/" + name for name in evidence)
    if signed and platform != "macos":
        expected.add(sums + ".asc")
    actual = set()
    for path in directory.rglob("*"):
        if path.is_symlink():
            raise ValueError("release_asset_symlink")
        if path.is_file():
            actual.add(path.relative_to(directory).as_posix())
    if actual != expected:
        raise ValueError("release_asset_set_invalid")
    checksum_text = "".join(f"{digest(directory / name)}  {name}\n" for name in sorted(names))
    if (directory / sums).read_text(encoding="utf-8") != checksum_text:
        raise ValueError("release_asset_checksum_changed")
    # Legal files stay inside the installers and on the companion release only.
    names.append(sums)
    if signed and platform != "macos":
        try:
            from .preview_signing import verify_gpg
        except ImportError:
            from preview_signing import verify_gpg
        verify_gpg(directory, platform, entry["signing"]["gpg_fingerprint"])
        names.append(sums + ".asc")
    return names


def upload(root: Path, platform: str, directory: Path, env: dict, request=api, run=subprocess.run) -> None:
    names = verify_assets(root, platform, directory, stable=env["GITHUB_REF"] == "refs/tags/v" + version(root))
    if env["GITHUB_REF"] == "refs/tags/v" + version(root):
        context = dispatch_context(root, env)

        def refresh():
            return gate(root, platform, env, request)

        for name in names:
            update_feed.attach(directory / name, context, refresh, run)
        update_feed.finish(root, context, stable_assets(version(root)), refresh, run)
        return
    for name in names:
        release = gate(root, platform, env, request)
        if any(asset.get("name") == name for asset in release.get("assets", [])):
            raise ValueError("release_asset_already_exists")
        run(["gh", "release", "upload", release["tag_name"], str(directory / name),
             "--repo", env["GITHUB_REPOSITORY"]], check=True)
    # Read-only final check: a concurrently published/moved draft is an error,
    # never something this command tries to repair by editing the release.
    gate(root, platform, env, request)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("gate", "admit", "stage", "verify", "collect", "collect-sources", "upload"))
    parser.add_argument("platform", choices=PLATFORMS)
    parser.add_argument("paths", nargs="*", type=Path)
    args = parser.parse_args()
    counts = {"gate": 0, "admit": 0, "stage": 1, "verify": 1, "collect": 3 + len(PLATFORMS[args.platform]),
              "collect-sources": 2, "upload": 1}
    if len(args.paths) != counts[args.command]:
        parser.error("incorrect path arguments")
    if args.command == "gate":
        gate(ROOT, args.platform, os.environ)
    elif args.command == "admit":
        print(admit(ROOT, args.platform, os.environ))
    elif args.command == "stage":
        stage(ROOT, args.platform, args.paths[0])
    elif args.command == "verify":
        verify_notices(args.paths[0], review(ROOT, args.platform))
    elif args.command == "collect":
        require_admission(ROOT, args.platform, os.environ)
        collect(ROOT, args.platform, args.paths[0], args.paths[3:], args.paths[1], args.paths[2])
    elif args.command == "collect-sources":
        collect_sources(ROOT, args.platform, *args.paths)
    else:
        upload(ROOT, args.platform, args.paths[0], os.environ)


if __name__ == "__main__":
    main()
