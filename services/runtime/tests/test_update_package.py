"""Synthetic signing vectors; never read CI secrets or user key files."""
from base64 import b64encode
from hashlib import blake2b
import tarfile

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
import pytest

from tools import update_package as updates


def signed(package, private=None):
    private = private or Ed25519PrivateKey.generate()
    identifier = b"12345678"
    public = b"Ed" + identifier + private.public_key().public_bytes_raw()
    payload = private.sign(blake2b(package.read_bytes()).digest())
    comment = f"timestamp:1\tfile:{package.name}\tversion:0.2.0".encode()
    packet = b64encode(b"ED" + identifier + payload)
    endorsement = b64encode(private.sign(payload + comment))
    text = b"test\n" + packet + b"\ntrusted comment: " + comment + b"\n" + endorsement
    package.with_name(package.name + ".sig").write_bytes(b64encode(text))
    return b64encode(b"test\n" + b64encode(public)).decode()


@pytest.mark.parametrize("platform", updates.EXTENSIONS)
def test_verified_payload_is_bound_to_file_version_key_and_bytes(tmp_path, platform):
    package = tmp_path / updates.name(platform, "0.2.0")
    package.write_bytes(b"finalized")
    public = signed(package)
    assert updates.verify(package, "0.2.0", public)
    with pytest.raises(ValueError, match="identity"):
        updates.verify(package, "0.2.1", public)
    other = tmp_path / "other"
    other.write_bytes(package.read_bytes())
    wrong = signed(other)
    with pytest.raises(InvalidSignature):
        updates.verify(package, "0.2.0", wrong)
    other.with_name("other.sig").write_bytes(package.with_name(package.name + ".sig").read_bytes())
    with pytest.raises(ValueError, match="identity"):
        updates.verify(other, "0.2.0", public)
    package.write_bytes(b"altered")
    with pytest.raises(InvalidSignature):
        updates.verify(package, "0.2.0", public)


def test_archive_keeps_bundle_executable_and_rejects_external_links(tmp_path):
    app = tmp_path / "Something To Tell Engine.app"
    app.mkdir()
    binary = app / "launcher"
    binary.write_bytes(b"app")
    binary.chmod(0o755)
    (app / "alias").symlink_to("launcher")
    output = tmp_path / "update.tar.gz"
    updates.archive_app(app, output)
    with tarfile.open(output) as archive:
        assert archive.getmember(app.name + "/launcher").mode & 0o111
        assert archive.getmember(app.name + "/alias").issym()
    (app / "outside").symlink_to(output)
    with pytest.raises(ValueError, match="link"):
        updates.archive_app(app, tmp_path / "rejected.tar.gz")
