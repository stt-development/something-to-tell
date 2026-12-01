"""Attach verified packages to an existing tagged draft; never create or publish it."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tomllib

ROOT = Path(__file__).resolve().parents[1]
PLATFORMS = {"linux": ("AppImage", "deb"), "macos": ("dmg",), "windows": ("exe",)}
LOCKS = ("uv.lock", "pnpm-lock.yaml", "apps/desktop/src-tauri/Cargo.lock")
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


def review(root: Path, platform: str) -> dict:
    """An absent/unapproved review is a blocker, never an empty notice fallback."""
    path = root / "third_party/distribution-review.json"
    if not path.is_file() or path.is_symlink():
        raise ValueError("release_review_missing")
    record = json.loads(path.read_text())
    if (record.get("schema_version") != 1 or record.get("version") != version(root)
            or record.get("distribution_approved") is not True
            or record.get("preview_signing_approved") is not True):
        raise ValueError("release_review_not_approved")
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
        identity["appimage_library_listing_sha256"] = digest(reports / "appimage-library-packages.txt")
    if platform == "windows":
        record = json.loads((reports / "package-verification.json").read_text(encoding="utf-8-sig"))
        webview = record.get("webview2_installer", {})
        if (record.get("webview_install_mode") != "offlineInstaller"
                or not re.fullmatch(r"[a-f0-9]{64}", webview.get("sha256", ""))
                or not re.fullmatch(r"[a-f0-9-]{36}", webview.get("download_guid", ""))
                or not isinstance(webview.get("bytes"), int) or webview["bytes"] <= 0
                or not isinstance(webview.get("installer_file_version"), str) or not webview["installer_file_version"]
                or webview.get("signature_valid") is not True
                or "O=Microsoft Corporation" not in webview.get("publisher", "")):
            raise ValueError("release_webview2_input_unidentified")
        identity["webview2_installer"] = webview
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
    # gh owns token handling; never interpolate user input into a shell command.
    result = subprocess.run(["gh", "api", endpoint], check=True, capture_output=True, text=True)
    return json.loads(result.stdout)


def gate(root: Path, platform: str, env: dict, request=api) -> dict:
    review(root, platform)
    repository = env.get("GITHUB_REPOSITORY", "")
    commit = env.get("STT_EXPECTED_COMMIT", "")
    release_id = env.get("STT_DRAFT_RELEASE_ID", "")
    if (env.get("GITHUB_EVENT_NAME") != "workflow_dispatch"
            or not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository)
            or not re.fullmatch(r"[a-f0-9]{40}", commit)
            or not re.fullmatch(r"[1-9][0-9]*", release_id)
            or commit != env.get("GITHUB_SHA")):
        raise ValueError("release_dispatch_invalid")
    prefix = f"repos/{repository}"
    release = request(f"{prefix}/releases/{release_id}")
    tag = release.get("tag_name", "")
    expected = re.escape("v" + version(root))
    if (release.get("id") != int(release_id) or release.get("draft") is not True
            or release.get("prerelease") is not True
            or not re.fullmatch(expected + r"(?:-(?:alpha|beta|rc|preview)\.[0-9]+)?", tag)
            or env.get("GITHUB_REF") != "refs/tags/" + tag):
        raise ValueError("release_must_be_matching_tagged_preview_draft")
    if request(f"{prefix}/commits/{tag}").get("sha") != commit:
        raise ValueError("release_tag_moved")
    # Require a complete successful functional run of this exact commit, not a PR
    # head/merge with merely similar files or an older green run before a failure.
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
    return release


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


def collect(root: Path, platform: str, destination: Path, packages: list[Path], installed: Path, reports: Path,
            *, fetch=None) -> None:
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
    # Source files travel beside packages only. Never stage them as installer resources.
    try:
        from .distribution_notices import input_bytes, download
    except ImportError:
        from distribution_notices import input_bytes, download
    for name, item in source_assets(entry, stem).items():
        data = input_bytes({"url": item["url"], "sha256": item["sha256"]},
                           root / "build/required-source-cache", fetch or download)
        (destination / name).write_bytes(data)
    for path in packages:
        shutil.copyfile(path, destination / f"{stem}.{path.suffix[1:]}")
    if platform == "windows":
        material = root / "build/preview-signing"
        shutil.copyfile(material / "windows.cer", destination / f"{stem}.cer")
        shutil.copyfile(material / "windows-signature.json", destination / "build-evidence/windows-signature.json")
        verify_authenticode(destination, stem, entry)
    for source in ("THIRD_PARTY_NOTICES.md", "DEPENDENCY_SOURCES.md"):
        shutil.copyfile(installed / source, destination / f"{stem}-{source}")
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


def verify_assets(root: Path, platform: str, directory: Path, *, signed=True) -> list[str]:
    entry = review(root, platform)
    verify_notices(directory / "licenses", entry)
    verify_build(directory / "build-evidence", entry, platform)
    stem = f"SomethingToTellEngine-{version(root)}-{platform}"
    names = [f"{stem}.{extension}" for extension in PLATFORMS[platform]]
    for name, item in source_assets(entry, stem).items():
        if digest(directory / name) != item["sha256"]:
            raise ValueError("release_source_asset_changed")
        names.append(name)
    evidence = list(evidence_names(platform))
    if platform == "windows":
        names.append(f"{stem}.cer")
        evidence.append("windows-signature.json")
        verify_authenticode(directory, stem, entry)
    for source in ("THIRD_PARTY_NOTICES.md", "DEPENDENCY_SOURCES.md"):
        target = f"{stem}-{source}"
        if digest(directory / target) != entry["files"][source]:
            raise ValueError("release_public_notice_changed")
        names.append(target)
    sums = f"SHA256SUMS-{platform}.txt"
    if signed and platform != "macos":
        names.append(f"PREVIEW-SIGNING-KEY-{platform}.asc")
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
    # Platform-distinct public legal filenames avoid concurrent platform uploads
    # overwriting each other. Nested legal files remain inside the installers.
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
    names = verify_assets(root, platform, directory)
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
    parser.add_argument("command", choices=("gate", "stage", "verify", "collect", "upload"))
    parser.add_argument("platform", choices=PLATFORMS)
    parser.add_argument("paths", nargs="*", type=Path)
    args = parser.parse_args()
    counts = {"gate": 0, "stage": 1, "verify": 1, "collect": 3 + len(PLATFORMS[args.platform]), "upload": 1}
    if len(args.paths) != counts[args.command]:
        parser.error("incorrect path arguments")
    if args.command == "gate":
        gate(ROOT, args.platform, os.environ)
    elif args.command == "stage":
        stage(ROOT, args.platform, args.paths[0])
    elif args.command == "verify":
        verify_notices(args.paths[0], review(ROOT, args.platform))
    elif args.command == "collect":
        collect(ROOT, args.platform, args.paths[0], args.paths[3:], args.paths[1], args.paths[2])
    else:
        upload(ROOT, args.platform, args.paths[0], os.environ)


if __name__ == "__main__":
    main()
