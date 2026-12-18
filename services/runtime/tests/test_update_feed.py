"""Exercise draft downloads, verification and races without GitHub credentials."""
import hashlib
import json
from pathlib import Path
import subprocess

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
import pytest

from services.runtime.tests.test_update_package import signed
from tools import draft_release, update_feed as feed, update_package

CONTEXT = (feed.REPO, "a" * 40, "123", "v0.2.0")
GROUPS = draft_release.stable_assets("0.2.0")


def sha(data):
    return hashlib.sha256(data).hexdigest()


class Draft:
    def __init__(self, root):
        self.root = root
        self.release = dict(id=123, target_commitish=CONTEXT[1], tag_name=CONTEXT[3],
                            name=CONTEXT[3], draft=True, prerelease=False, assets=[])
        self.files = {}
        self.writes = []
        self.race = False

    def add(self, name, data):
        self.files[name] = data
        self.release["assets"].append(dict(id=len(self.files), name=name, state="uploaded",
                                           digest="sha256:" + sha(data)))

    def run(self, args, *, check, stdout=None):
        if stdout is not None:
            assert check and args[:2] == ["gh", "api"]
            asset = self.release["assets"][int(args[2].split("/")[-1]) - 1]
            stdout.write(self.files[asset["name"]])
            return
        assert not check and args[:4] == ["gh", "release", "upload", CONTEXT[3]]
        assert args[5:] == ["--repo", feed.REPO]
        path = Path(args[4])
        self.writes.append(path.name)
        self.add(path.name, path.read_bytes())
        return subprocess.CompletedProcess(args, int(self.race))

    def finish(self):
        return feed.finish(self.root, CONTEXT, GROUPS, lambda: self.release, self.run)


@pytest.fixture()
def draft(tmp_path, monkeypatch):
    draft = Draft(tmp_path)
    (tmp_path / "release-notes.json").write_text(json.dumps({"0.2.0": ["New map.", "New example."]}))
    key = Ed25519PrivateKey.generate()
    for platform, group in GROUPS.items():
        package = tmp_path / update_package.name(platform, "0.2.0")
        package.write_bytes(b"synthetic")
        public = signed(package, key)
        sums = f"SHA256SUMS-{platform}.txt"
        lines = []
        for name in sorted(group - {sums, sums + ".asc"}):
            path = tmp_path / name
            data = path.read_bytes() if path.exists() else b"other"
            draft.add(name, data)
            lines.append(f"{sha(data)}  {name}\n")
        draft.add(sums, "".join(lines).encode())
        if platform != "macos":
            draft.add(sums + ".asc", b"gpg")
    monkeypatch.setattr(update_package, "pinned_key", lambda root: public)
    return draft


@pytest.mark.parametrize("race", [False, True])
def test_last_upload_assembles_once_and_retries_verify_identical_bytes(draft, race):
    draft.race = race
    last = draft.release["assets"].pop()
    assert not draft.finish() and not draft.writes
    draft.release["assets"].append(last)
    assert draft.finish() and draft.finish()
    assert draft.writes == ["latest.json"]
    manifest = json.loads(draft.files["latest.json"])
    assert manifest["notes"] == "- New map.\n- New example."
    assert manifest["version"] == "0.2.0"
    assert set(manifest["platforms"]) == {"windows-x86_64", "linux-x86_64", "darwin-aarch64"}
    for platform, target in feed.TARGETS.items():
        name = update_package.name(platform, "0.2.0")
        assert manifest["platforms"][target] == {
            "url": f"https://github.com/{feed.REPO}/releases/download/v0.2.0/{name}",
            "signature": draft.files[name + ".sig"].decode(),
        }


@pytest.mark.parametrize("change", [dict(draft=False), dict(prerelease=True), dict(id=456),
                                    dict(name="Other"), dict(tag_name="v0.2.1"), dict(target_commitish="b"*40)])
def test_wrong_release_fails_before_upload(draft, change):
    draft.release.update(change)
    with pytest.raises(ValueError, match="identity"):
        draft.finish()
    assert not draft.writes


def test_reject_conflict_and_incomplete_existing_manifest(draft):
    draft.add("latest.json", b"wrong")
    with pytest.raises(ValueError, match="conflict"):
        draft.finish()
    draft.release["assets"][0]["state"] = "starter"
    with pytest.raises(ValueError, match="incomplete"):
        draft.finish()
    assert not draft.writes


def test_fail_closed_on_corruption_even_with_rewritten_checksums(draft):
    name = update_package.name("linux", "0.2.0")
    sums = "SHA256SUMS-linux.txt"
    old = sha(draft.files[name])
    draft.files[name] = b"changed"
    with pytest.raises(ValueError, match="download_digest"):
        draft.finish()
    assets = {asset["name"]: asset for asset in draft.release["assets"]}
    assets[name]["digest"] = "sha256:" + sha(draft.files[name])
    with pytest.raises(ValueError, match="checksum_mismatch"):
        draft.finish()
    draft.files[sums] = draft.files[sums].replace(old.encode(), sha(draft.files[name]).encode())
    assets[sums]["digest"] = "sha256:" + sha(draft.files[sums])
    with pytest.raises(InvalidSignature):
        draft.finish()
    assert not draft.writes


def test_workspace_version_has_release_notes():
    # Catch a missing entry during PR verification, before pushing a release tag.
    root = draft_release.ROOT
    assert feed.release_notes(root, draft_release.version(root))


@pytest.mark.parametrize("lines", [None, [], [" "], ["a\nb"], ["x" * 500], [42], ["a"] * 6])
def test_reject_missing_or_invalid_release_notes(tmp_path, lines):
    catalog = {} if lines is None else {"1.0.0": lines}
    (tmp_path / "release-notes.json").write_text(json.dumps(catalog))
    with pytest.raises(ValueError, match="release_notes"):
        feed.release_notes(tmp_path, "1.0.0")
