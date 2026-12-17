"""Sign finalized updater bytes only; candidate checks never need repository secrets."""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

EXTENSIONS = {"linux": "AppImage", "windows": "exe", "macos": "app.tar.gz"}
KEY = "TAURI_SIGNING_PRIVATE_KEY"
PASSWORD = "TAURI_SIGNING_PRIVATE_KEY_PASSWORD"


def name(platform: str, version: str) -> str:
    return f"SomethingToTellEngine-{version}-{platform}.{EXTENSIONS[platform]}"


def pinned_key(root: Path) -> str:
    config = json.loads((root / "apps/desktop/src-tauri/tauri.conf.json").read_bytes())
    updater = config["plugins"]["updater"]
    if updater.get("requireSignedVersion") is not True or not updater.get("pubkey"):
        raise ValueError("update_trust_missing")
    return updater["pubkey"]


def verify(package: Path, version: str, public: str) -> str:
    """Verify Tauri CLI's prehashed minisign payload and authenticated comment."""
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    signature = package.with_name(package.name + ".sig")
    if (package.is_symlink() or not package.is_file() or not package.stat().st_size
            or signature.is_symlink() or not signature.is_file() or signature.stat().st_size > 8192):
        raise ValueError("update_payload_missing")
    encoded = signature.read_text(encoding="ascii").strip()
    key = base64.b64decode(base64.b64decode(public, validate=True).splitlines()[1], validate=True)
    _, packet, comment, endorsement = base64.b64decode(encoded, validate=True).splitlines()
    raw = base64.b64decode(packet, validate=True)
    if (len(key) != 42 or key[:2] != b"Ed" or len(raw) != 74 or raw[:2] != b"ED"
            or key[2:10] != raw[2:10] or not comment.startswith(b"trusted comment: ")):
        raise ValueError("update_signature_invalid")
    verifier = Ed25519PublicKey.from_public_bytes(key[10:])
    comment = comment.removeprefix(b"trusted comment: ")
    verifier.verify(base64.b64decode(endorsement, validate=True), raw[10:] + comment)
    fields = comment.decode("utf-8").split("\t")
    for field, value in (("file:", package.name), ("version:", version)):
        if [part for part in fields if part.startswith(field)] != [field + value]:
            raise ValueError("update_identity_mismatch")
    with package.open("rb") as stream:
        verifier.verify(raw[10:], hashlib.file_digest(stream, "blake2b").digest())
    return encoded


def archive_app(app: Path, target: Path) -> None:
    """Preserve executable modes and framework links inside one signed app."""
    if app.is_symlink() or app.name != "Something To Tell Engine.app" or not app.is_dir():
        raise ValueError("update_app_invalid")
    for item in app.rglob("*"):
        if item.is_symlink() and (item.readlink().is_absolute()
                                  or not item.resolve(strict=True).is_relative_to(app.resolve())):
            raise ValueError("update_link_invalid")
    with tarfile.open(target, "x:gz", dereference=False) as archive:
        archive.add(app, arcname=app.name)


def signer(root: Path, env: dict, *args: str) -> None:
    # Never include passwords in argv or echo CLI output (including generated keys).
    cli = root / "apps/desktop/node_modules/@tauri-apps/cli/tauri.js"
    result = subprocess.run(["node", str(cli), "signer", *args], env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=300)
    if result.returncode:
        raise ValueError("update_signing_failed")


def prepare(root: Path, platform: str, version: str, folder: Path, env: dict,
            *, probe: bool, candidate: Path | None = None) -> None:
    package = folder / name(platform, version)
    clean = {k: v for k, v in env.items() if not k.startswith("TAURI_SIGNING_")}
    if candidate is not None:
        if candidate.is_symlink() or not candidate.is_file() or candidate.suffix != package.suffix:
            raise ValueError("update_candidate_invalid")
        shutil.copyfile(candidate, package)
    elif platform == "macos":
        archive_app(Path(env["STT_FINAL_APP"]), package)
    if package.is_symlink() or not package.is_file() or not package.stat().st_size:
        raise ValueError("update_payload_missing")
    if probe:
        # The entire probe directory is discarded, never sent to upload-artifact.
        private = folder / "disposable"
        signer(root, clean, "generate", "--ci", "-w", str(private))
        public = private.with_suffix(".pub").read_text().strip()
        clean.update(TAURI_SIGNING_PRIVATE_KEY_PATH=str(private), TAURI_SIGNING_PRIVATE_KEY_PASSWORD="")
    else:
        public = pinned_key(root)
        if not env.get(KEY) or not env.get(PASSWORD):
            raise ValueError("update_credentials_missing")
        clean.update({KEY: env[KEY], PASSWORD: env[PASSWORD]})
    signer(root, clean, "sign", "--app-version", version, str(package))
    verify(package, version, public)


def main() -> None:
    import draft_release as release

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platform", choices=EXTENSIONS)
    parser.add_argument("--probe", action="store_true")
    args = parser.parse_args()
    root = release.ROOT
    version = release.version(root)
    if args.probe:
        if os.environ.get("STT_DRAFT_RELEASE_ID") or KEY in os.environ or PASSWORD in os.environ:
            raise ValueError("update_probe_must_be_isolated")
        with tempfile.TemporaryDirectory() as temporary:
            source = None
            if args.platform == "linux":
                source = Path(os.environ["STT_VERIFIED_APPIMAGE"])
            elif args.platform == "windows":
                source, = (root / "apps/desktop/src-tauri/target/release/bundle/nsis").glob("*.exe")
            prepare(root, args.platform, version, Path(temporary), os.environ, probe=True, candidate=source)
    else:
        release.require_admission(root, args.platform, os.environ)
        if os.environ["GITHUB_REF"] != "refs/tags/v" + version:
            raise ValueError("update_stable_only")
        directory = Path(os.environ["RUNNER_TEMP"]) / "draft-packages"
        prepare(root, args.platform, version, directory, os.environ, probe=False)
        release.write_sums(directory, args.platform)


if __name__ == "__main__":
    main()
