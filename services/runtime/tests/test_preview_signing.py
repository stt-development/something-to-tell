"""Signing policy and secret isolation tests; no project keys or uploads."""
from contextlib import contextmanager
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml

from tools import draft_release as release
from tools import preview_signing as signing

FINGERPRINT = "A1" * 20
ROOT = Path(__file__).parents[3]


def colons(kind="pub", fingerprint=FINGERPRINT):
    return f"{kind}:::::::::\nfpr:::::::::{fingerprint}:\nsub:::::::::\nfpr:::::::::{'B2' * 20}:\n".encode()


def valid_status(fingerprint=FINGERPRINT):
    return f"[GNUPG:] VALIDSIG {'B2' * 20} 2026-11-30 123 0 4 0 1 8 00 {fingerprint}\n".encode()


def test_primary_identity_ignores_subkey_fingerprint():
    assert signing.primary_fingerprints(colons()) == [FINGERPRINT]
    signing.check_status(valid_status(), FINGERPRINT)


@pytest.mark.parametrize("status", [b"", b"[GNUPG:] BADSIG test\n", valid_status() * 2,
    valid_status("C3" * 20), valid_status().replace(b" 1 8 00 ", b" 1 2 00 "),
    valid_status() + b"[GNUPG:] EXPKEYSIG test\n"])
def test_wrong_expired_multiple_or_non_sha256_signatures_rejected(status):
    with pytest.raises(ValueError, match="preview_gpg_"):
        signing.check_status(status, FINGERPRINT)


@pytest.mark.parametrize("value", ["", "key@example.com", "A1" * 19, FINGERPRINT.lower(), FINGERPRINT + ";command"])
def test_full_pinned_fingerprint_required(value):
    with pytest.raises(ValueError, match="fingerprint_invalid"):
        signing.fingerprint(value)


def test_invoke_never_prints_secret_failure_details_or_passes_stdin_in_argv(monkeypatch):
    calls = []

    def run(argv, **kwargs):
        calls.append((argv, kwargs))
        return SimpleNamespace(returncode=1, stderr=b"sensitive-secret-error")

    monkeypatch.setattr(signing.subprocess, "run", run)
    with pytest.raises(ValueError, match="^preview_gpg_operation_failed$"):
        signing.invoke(["gpg"], "--import", data=b"synthetic-private-key")
    assert calls[0][0] == ["gpg", "--import"]
    assert calls[0][1]["input"] == b"synthetic-private-key"


@pytest.mark.parametrize("platform", ["linux", "windows"])
def test_public_key_export_hashes_and_detached_signature_flow(tmp_path, monkeypatch, platform):
    (tmp_path / "installer.bin").write_bytes(b"synthetic installer")
    calls = []

    @contextmanager
    def owned():
        yield ["gpg", "--homedir", "owned-test-home"]

    def invoke(command, *args, data=None):
        calls.append((command, args, data))
        if "--list-secret-keys" in args:
            return SimpleNamespace(stdout=colons("sec"))
        if "--list-keys" in args:
            return SimpleNamespace(stdout=colons())
        if "--export" in args:
            return SimpleNamespace(stdout=b"-----BEGIN PGP PUBLIC KEY BLOCK-----\nsynthetic-public\n")
        if "--detach-sign" in args:
            Path(args[args.index("--output") + 1]).write_bytes(b"synthetic-signature")
        return SimpleNamespace(stdout=valid_status() if "--verify" in args else b"")

    monkeypatch.setattr(signing, "keyring", owned)
    monkeypatch.setattr(signing, "invoke", invoke)
    env = {"STT_GPG_PRIVATE_KEY": "synthetic-private", "STT_GPG_PASSPHRASE": "synthetic-password"}
    release.write_sums(tmp_path, platform)
    signing.sign_gpg(tmp_path, platform, FINGERPRINT, env)
    sums = (tmp_path / f"SHA256SUMS-{platform}.txt").read_text()
    assert f"PREVIEW-SIGNING-KEY-{platform}.asc" in sums
    assert f"SHA256SUMS-{platform}.txt" not in sums
    assert "synthetic-private" not in str([args for _, args, _ in calls])
    sign_call = next(args for _, args, _ in calls if "--detach-sign" in args)
    assert "--passphrase-fd" in sign_call and "--local-user" in sign_call
    assert next(data for _, args, data in calls if "--detach-sign" in args) == b"synthetic-password\n"
    with pytest.raises(ValueError, match="preview_gpg_output_exists"):
        signing.sign_gpg(tmp_path, platform, FINGERPRINT, env)


def test_missing_secret_fails_before_invoking_gpg(tmp_path, monkeypatch):
    monkeypatch.setattr(signing, "keyring", lambda: pytest.fail("must not access a keyring"))
    with pytest.raises(ValueError, match="preview_gpg_secret_missing"):
        signing.sign_gpg(tmp_path, "linux", FINGERPRINT, {})


def test_checksum_regeneration_is_idempotent_and_excludes_only_its_signature(tmp_path):
    (tmp_path / "installer.exe").write_bytes(b"installer")
    (tmp_path / "PREVIEW-SIGNING-KEY-windows.asc").write_bytes(b"public key")
    release.write_sums(tmp_path, "windows")
    first = (tmp_path / "SHA256SUMS-windows.txt").read_bytes()
    (tmp_path / "SHA256SUMS-windows.txt.asc").write_bytes(b"detached signature")
    release.write_sums(tmp_path, "windows")
    assert (tmp_path / "SHA256SUMS-windows.txt").read_bytes() == first
    assert b"PREVIEW-SIGNING-KEY-windows.asc" in first


@pytest.mark.parametrize("platform", ["linux", "windows", "macos"])
def test_review_requires_the_agreed_platform_signing_mode(platform):
    entry = {"signing": {"mode": release.SIGNING[platform], "gpg_fingerprint": FINGERPRINT,
                         "certificate_sha256": "a" * 64}}
    assert release.signing_review(entry, platform) == entry["signing"]
    entry["signing"]["mode"] = "unsigned"
    with pytest.raises(ValueError, match="release_signing_policy_mismatch"):
        release.signing_review(entry, platform)


@pytest.mark.parametrize("missing,error", [("gpg_fingerprint", "release_gpg_identity_missing"),
                                          ("certificate_sha256", "release_certificate_identity_missing")])
def test_signing_cannot_fall_back_to_an_unpinned_identity(missing, error):
    entry = {"signing": {"mode": release.SIGNING["windows"], "gpg_fingerprint": FINGERPRINT,
                         "certificate_sha256": "a" * 64}}
    del entry["signing"][missing]
    with pytest.raises(ValueError, match=error):
        release.signing_review(entry, "windows")


def test_windows_native_receipt_binds_certificate_and_post_signing_package(tmp_path):
    (tmp_path / "build-evidence").mkdir()
    stem = "SomethingToTellEngine-0.1.0-windows"
    (tmp_path / f"{stem}.exe").write_bytes(b"synthetic signed installer")
    (tmp_path / f"{stem}.cer").write_bytes(b"synthetic public certificate")
    sha = release.digest(tmp_path / f"{stem}.cer")
    entry = {"signing": {"certificate_sha256": sha}}
    receipt = {"schema_version": 1, "certificate_sha256": sha,
               "package_sha256": release.digest(tmp_path / f"{stem}.exe"),
               "self_signed": True, "signature_valid": True, "timestamped": False}
    (tmp_path / "build-evidence/windows-signature.json").write_text(json.dumps(receipt))
    release.verify_authenticode(tmp_path, stem, entry)
    (tmp_path / f"{stem}.exe").write_bytes(b"tampered package")
    with pytest.raises(ValueError, match="release_authenticode_evidence_changed"):
        release.verify_authenticode(tmp_path, stem, entry)


@pytest.mark.parametrize("platform", ["linux", "windows", "macos"])
def test_secrets_only_exist_in_explicit_draft_signing_steps(platform):
    workflow = yaml.load((ROOT / f".github/workflows/{platform}-candidate.yml").read_text(), Loader=yaml.BaseLoader)
    build = workflow["jobs"][f"{platform}-candidate"]
    attach = workflow["jobs"]["attach-draft"]
    guard = "github.event_name == 'workflow_dispatch' && inputs.draft_release_id != ''"
    assert attach["if"] == guard
    for name, job in workflow["jobs"].items():
        assert "secrets." not in str(job.get("env", {}))
        for step in job["steps"]:
            if "secrets." not in str(step):
                continue
            assert "secrets." not in step["run"]
            if "TAURI_SIGNING_PRIVATE_KEY" in step.get("env", {}):
                assert name == f"{platform}-candidate"
                assert step["if"] == guard + " && startsWith(github.ref, 'refs/tags/v') && !contains(github.ref, '-')"
                assert set(step["env"]) == {"TAURI_SIGNING_PRIVATE_KEY", "TAURI_SIGNING_PRIVATE_KEY_PASSWORD"}
                assert step["run"].endswith(f"tools/update_package.py {platform}")
            elif name == "attach-draft":
                assert set(step["env"]) == {"GH_TOKEN", "STT_DRAFT_RELEASE_ID", "STT_EXPECTED_COMMIT", "STT_GPG_PRIVATE_KEY", "STT_GPG_PASSPHRASE"}
                assert f"preview_signing.py checksums {platform}" in step["run"]
            else:
                assert platform == "windows" and step["if"] == guard
                assert "preview_signing.py windows-installer windows" in step["run"]
    attachment = "\n".join(step.get("run", "") for step in attach["steps"])
    if platform != "macos":
        assert attachment.index("preview_signing.py checksums") < attachment.index("draft_release.py upload")
    if platform == "windows":
        scripts = "\n".join(step.get("run", "") for step in build["steps"])
        assert scripts.index("test-preview-windows.ps1") < scripts.index("scripts.build_desktop_runtime")
        assert scripts.index("tauri.js build") < scripts.index("preview_signing.py windows-installer") < scripts.index("draft_release.py collect")


def test_windows_script_cleans_owned_certificates_and_never_timestamps_or_signs_runtime():
    source = (ROOT / "tools/sign-preview-windows.ps1").read_text()
    assert "finally" in source and "certutil.exe -f -delstore Root $thumbprint" in source
    assert "-DeleteKey -Force" in source and "$myStore.Close()" in source
    assert "EphemeralKeySet" in source
    assert source.index("$sha -cne $CertificateSha256") < source.index("$myStore.Add($certificate)")
    assert "Get-AuthenticodeSignature -LiteralPath $item.FullName" in source
    assert "-HashAlgorithm SHA256" in source
    assert "-TimestampServer" not in source and "runtime/" not in source


def test_native_signing_is_noninteractive_bounded_and_keeps_real_verification():
    workflow = yaml.load((ROOT / ".github/workflows/windows-candidate.yml").read_text(), Loader=yaml.BaseLoader)
    steps = workflow["jobs"]["windows-candidate"]["steps"]
    for name in ("Test disposable Authenticode signing without project secrets", "Sign only the approved preview installer"):
        step = next(step for step in steps if step.get("name") == name)
        assert step["timeout-minutes"] == "3"
        assert "continue-on-error" not in step
    source = (ROOT / "tools/sign-preview-windows.ps1").read_text()
    assert "$rootStore.Add(" not in source and "$rootStore.Remove(" not in source
    assert "certutil.exe -f -addstore Root $public" in source
    assert "certutil.exe -silent" not in source
    assert "Get-AuthenticodeSignature -LiteralPath $item.FullName" in source
    assert "$verified.Status -ne 'Valid'" in source
    assert "-Confirm:$false" in source
    fixture = (ROOT / "tools/test-preview-windows.ps1").read_text()
    assert "/target:exe" in fixture and "SigningFixture.cs" in fixture
    assert "System32/where.exe" not in fixture
    for text in (source, fixture):
        assert "$env:GITHUB_ACTIONS -ne 'true'" in text
        assert "$env:RUNNER_ENVIRONMENT -ne 'github-hosted'" in text
    assert "WindowsBuiltInRole]::Administrator" in source
    assert "::new('Root', 'LocalMachine')" in source
    assert "::new('My', 'CurrentUser')" in source
    assert "Cert:\\LocalMachine\\Root\\" in fixture
