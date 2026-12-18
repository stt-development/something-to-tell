"""Assemble the stable Tauri manifest from immutable GitHub draft assets."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

try:
    from . import update_package
except ImportError:
    import update_package

REPO = "stt-development/something-to-tell"
TARGETS = {"windows": "windows-x86_64", "macos": "darwin-aarch64", "linux": "linux-x86_64"}
FEED = "latest.json"


def release_notes(root: Path, version: str) -> str:
    """Share a short, version-specific list between GitHub and the desktop updater."""
    catalog = json.loads((root / "release-notes.json").read_text(encoding="utf-8"))
    lines = catalog.get(version) if isinstance(catalog, dict) else None
    if (not isinstance(lines, list) or not 1 <= len(lines) <= 5
            or any(not isinstance(line, str) or not line.strip() or not line.isprintable()
                   for line in lines)):
        raise ValueError(f"release_notes_missing_or_invalid: {version}")
    notes = "\n".join(f"- {line.strip()}" for line in lines)
    if len(notes) > 500:
        raise ValueError(f"release_notes_too_long: {version}")
    return notes


def fingerprint(path: Path) -> str:
    with path.open("rb") as stream:
        return "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()


def inventory(release, context):
    """The enclosing gate also checks live tag resolution, Functional and sources."""
    repo, commit, draft_id, tag = context
    if (repo != REPO or not re.fullmatch(r"v\d+\.\d+\.\d+", tag)
            or release.get("id") != int(draft_id) or release.get("target_commitish") != commit
            or release.get("tag_name") != tag or release.get("name") != tag
            or release.get("draft") is not True or release.get("prerelease") is not False):
        raise ValueError("update_draft_identity")
    assets = {}
    seen = set()
    for asset in release["assets"]:
        name, identifier = asset["name"], asset["id"]
        if name in assets or type(identifier) is not int or identifier <= 0 or identifier in seen:
            raise ValueError("update_asset_identity")
        seen.add(identifier)
        if asset["state"] == "uploaded":
            if not re.fullmatch(r"sha256:[a-f0-9]{64}", asset.get("digest") or ""):
                raise ValueError("update_asset_digest")
            assets[name] = (identifier, asset["digest"])
        else:
            # A different platform may still be streaming its attachment.
            assets[name] = None
    return assets


def attach(path, context, refresh, run):
    """Accept an existing asset only if identical, including a concurrent winner."""
    repo, _, _, tag = context
    expected = fingerprint(path)
    assets = inventory(refresh(), context)
    if path.name not in assets:
        result = run(["gh", "release", "upload", tag, str(path), "--repo", repo], check=False)
        assets = inventory(refresh(), context)
        if result.returncode and path.name not in assets:
            result.check_returncode()
    if not assets.get(path.name) or assets[path.name][1] != expected:
        raise ValueError("update_asset_conflict")


def download(path, asset, run):
    identifier, expected = asset
    with path.open("xb") as stream:
        run(["gh", "api", f"repos/{REPO}/releases/assets/{identifier}",
             "-H", "Accept: application/octet-stream"], stdout=stream, check=True)
    if fingerprint(path) != expected:
        raise ValueError("update_download_digest")


def finish(root, context, groups, refresh, run):
    """Earlier uploaders can exit; the last complete set must pass every check."""
    assets = inventory(refresh(), context)
    required = set().union(*groups.values())
    if groups.keys() != TARGETS.keys() or assets.keys() - required - {FEED}:
        raise ValueError("update_unexpected_assets")
    missing = {name for name in required if not assets.get(name)}
    if missing:
        if FEED in assets:
            raise ValueError("update_incomplete_feed")
        print("Awaiting draft assets:", ", ".join(sorted(missing)))
        return False

    def unchanged():
        release = refresh()
        current = inventory(release, context)
        if {k: v for k, v in current.items() if k != FEED} != {k: assets[k] for k in required}:
            raise ValueError("update_draft_changed")
        return release

    tag = context[3]
    version = tag[1:]
    notes = release_notes(root, version)
    public = update_package.pinned_key(root)
    platforms = {}
    with TemporaryDirectory() as temp:
        for platform, target in TARGETS.items():
            sums = f"SHA256SUMS-{platform}.txt"
            names = groups[platform] - {sums, sums + ".asc"}
            checksum = Path(temp) / sums
            download(checksum, assets[sums], run)
            expected = "".join(f"{assets[n][1][7:]}  {n}\n" for n in sorted(names))
            if checksum.read_text(encoding="utf-8") != expected:
                raise ValueError("update_checksum_mismatch")
            filename = update_package.name(platform, version)
            for name in (filename, filename + ".sig"):
                download(Path(temp) / name, assets[name], run)
            platforms[target] = {
                "url": f"https://github.com/{REPO}/releases/download/{tag}/{filename}",
                "signature": update_package.verify(Path(temp) / filename, version, public),
            }
        manifest = Path(temp) / FEED
        data = {"version": version, "notes": notes, "platforms": platforms}
        manifest.write_bytes((json.dumps(data, sort_keys=True, indent=2) + "\n").encode())
        attach(manifest, context, unchanged, run)
    return True
