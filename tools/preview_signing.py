"""Sign approved preview assets with project keys, never a user's default keyring."""
from __future__ import annotations

import argparse
from contextlib import contextmanager
import os
from pathlib import Path
import re
import subprocess
import tempfile

try:
    from . import draft_release as release
except ImportError:
    import draft_release as release


@contextmanager
def keyring():
    # A short path also avoids GPG Unix-domain socket length limits on macOS.
    with tempfile.TemporaryDirectory(prefix="stt-gpg-", dir="/tmp" if os.name != "nt" else None) as temporary:
        home = Path(temporary)
        home.chmod(0o700)
        command = ["gpg", "--homedir", str(home), "--no-options", "--batch", "--no-tty"]
        try:
            yield command
        finally:
            # Stop only the agent owned by this disposable homedir, not the user.
            subprocess.run(["gpgconf", "--homedir", str(home), "--kill", "gpg-agent"],
                           capture_output=True, check=False)


def fingerprint(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"(?:[A-F0-9]{40}|[A-F0-9]{64})", value):
        raise ValueError("preview_gpg_fingerprint_invalid")
    return value


def invoke(command: list[str], *arguments: str, data: bytes | None = None):
    # Never echo GPG stderr/input: secret import/passphrase errors can contain
    # caller-controlled text. Secrets are sent on stdin, never process argv.
    result = subprocess.run([*command, *arguments], input=data, capture_output=True)
    if result.returncode:
        raise ValueError("preview_gpg_operation_failed")
    return result


def primary_fingerprints(colons: bytes) -> list[str]:
    result = []
    primary = False
    for line in colons.decode("utf-8").splitlines():
        fields = line.split(":")
        if fields[0] in ("sec", "pub"):
            primary = True
        elif fields[0] in ("ssb", "sub"):
            primary = False
        elif fields[0] == "fpr" and primary:
            result.append(fields[9])
            primary = False
    return result


def check_status(status: bytes, expected: str) -> None:
    records = [line.split() for line in status.decode("utf-8").splitlines() if line.startswith("[GNUPG:] ")]
    failures = {"BADSIG", "ERRSIG", "REVKEYSIG", "EXPKEYSIG", "EXPSIG", "NO_PUBKEY", "FAILURE"}
    valid = [item for item in records if item[1] == "VALIDSIG"]
    if len(valid) != 1 or any(item[1] in failures for item in records):
        raise ValueError("preview_gpg_signature_invalid")
    fields = valid[0]
    if len(fields) not in (11, 12) or fields[9] != "8" or (fields[11] if len(fields) == 12 else fields[2]) != fingerprint(expected):
        raise ValueError("preview_gpg_signer_mismatch")


def verify_gpg(directory: Path, platform: str, expected: str) -> None:
    expected = fingerprint(expected)
    public = directory / f"PREVIEW-SIGNING-KEY-{platform}.asc"
    sums = directory / f"SHA256SUMS-{platform}.txt"
    if public.stat().st_size > 128 * 1024 or public.is_symlink():
        raise ValueError("preview_gpg_public_key_invalid")
    with keyring() as command:
        invoke(command, "--import", data=public.read_bytes())
        keys = primary_fingerprints(invoke(command, "--with-colons", "--list-keys").stdout)
        if keys != [expected]:
            raise ValueError("preview_gpg_signer_mismatch")
        result = invoke(command, "--status-fd", "1", "--verify", str(sums) + ".asc", str(sums))
        check_status(result.stdout, expected)


def sign_gpg(directory: Path, platform: str, expected: str, env: dict) -> None:
    expected = fingerprint(expected)
    secret = env.get("STT_GPG_PRIVATE_KEY", "")
    password = env.get("STT_GPG_PASSPHRASE", "")
    if not secret or not password or "\n" in password or "\r" in password:
        raise ValueError("preview_gpg_secret_missing")
    public = directory / f"PREVIEW-SIGNING-KEY-{platform}.asc"
    sums = directory / f"SHA256SUMS-{platform}.txt"
    signature = sums.with_name(sums.name + ".asc")
    if public.exists() or signature.exists():
        raise ValueError("preview_gpg_output_exists")
    with keyring() as command:
        invoke(command, "--import", data=secret.encode("utf-8"))
        keys = primary_fingerprints(invoke(command, "--with-colons", "--list-secret-keys").stdout)
        if keys != [expected]:
            raise ValueError("preview_gpg_signer_mismatch")
        exported = invoke(command, "--armor", "--export", expected).stdout
        if not exported.startswith(b"-----BEGIN PGP PUBLIC KEY BLOCK-----"):
            raise ValueError("preview_gpg_public_key_invalid")
        public.write_bytes(exported)
        # Certificate/exported public key must be checksummed too. Exclude only
        # the checksum file and its signature; do not hash a prior sums file.
        release.write_sums(directory, platform)
        invoke(command, "--pinentry-mode", "loopback", "--passphrase-fd", "0",
               "--local-user", expected, "--digest-algo", "SHA256", "--armor",
               "--output", str(signature), "--detach-sign", str(sums),
               data=(password + "\n").encode("utf-8"))
    verify_gpg(directory, platform, expected)


def sign_windows(root: Path, installer: Path, entry: dict) -> None:
    if installer.suffix != ".exe" or installer.is_symlink() or not installer.is_file():
        raise ValueError("preview_installer_invalid")
    destination = root / "build/preview-signing"
    destination.mkdir(parents=True, exist_ok=False)
    result = subprocess.run([
        "pwsh", "-NoProfile", "-NonInteractive", "-File", str(root / "tools/sign-preview-windows.ps1"),
        "-Installer", str(installer.resolve()), "-CertificateSha256", entry["signing"]["certificate_sha256"],
        "-Output", str(destination.resolve()),
    ], capture_output=True)
    if result.returncode:
        raise ValueError("preview_authenticode_failed")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("checksums", "windows-installer"))
    parser.add_argument("platform", choices=("linux", "windows"))
    parser.add_argument("path", type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    if args.command == "windows-installer":
        if args.platform != "windows":
            parser.error("Authenticode requires the Windows native job")
        release.require_admission(root, args.platform, os.environ)
        sign_windows(root, args.path, release.review(root, args.platform))
    else:
        release.gate(root, args.platform, os.environ)
        entry = release.review(root, args.platform)
        stable = os.environ["GITHUB_REF"] == "refs/tags/v" + release.version(root)
        release.verify_assets(root, args.platform, args.path, signed=False, stable=stable)
        sign_gpg(args.path, args.platform, entry["signing"]["gpg_fingerprint"], os.environ)
        release.verify_assets(root, args.platform, args.path, stable=stable)


if __name__ == "__main__":
    main()
