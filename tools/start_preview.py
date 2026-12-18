"""Start reviewed desktop builds from a deliberately pushed release tag."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import subprocess

try:
    from . import draft_release as release, release_notes
except ImportError:
    import draft_release as release
    import release_notes


def post(endpoint: str, payload: dict):
    result = subprocess.run(
        ["gh", "api", "--method", "POST", endpoint, "--input", "-"],
        input=json.dumps(payload), check=True, stdout=subprocess.PIPE, text=True,
    )
    return json.loads(result.stdout) if result.stdout.strip() else None


def start(root: Path, env: dict, request=release.api, create=post) -> int:
    version = release.version(root)
    repository, commit, ref = (env.get(name, "") for name in ("GITHUB_REPOSITORY", "GITHUB_SHA", "GITHUB_REF"))
    prefix = f"repos/{repository}"
    match = re.fullmatch(rf"refs/tags/v{re.escape(version)}(?:-preview\.[1-9][0-9]*)?", ref)
    if (env.get("GITHUB_EVENT_NAME") != "push" or not match
            or not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository)
            or not re.fullmatch(r"[a-f0-9]{40}", commit)):
        raise ValueError("release_preview_tag_push_required")
    tag = ref.removeprefix("refs/tags/")
    prerelease = "-" in tag
    platforms = release.approved_review(root).get("platforms")
    if not isinstance(platforms, dict) or not platforms or not platforms.keys() <= release.PLATFORMS.keys():
        raise ValueError("release_preview_platforms_invalid")
    if not prerelease and platforms.keys() != release.PLATFORMS.keys():
        raise ValueError("release_stable_targets_incomplete")
    if (request(f"{prefix}/git/ref/heads/main").get("object", {}).get("sha") != commit
            or request(f"{prefix}/commits/{tag}").get("sha") != commit):
        raise ValueError("release_preview_tag_not_at_main")
    release.require_functional(repository, commit, request)

    descriptions = {
        "linux": "- Ubuntu Desktop 26.10 x86_64: AppImage. Requires FUSE; verify the signed checksums.",
        "windows": "- Windows 11 x64: self-signed installer. WebView2 is downloaded if needed; "
                   "the Microsoft Visual C++ x64 Redistributable is installed separately.",
        "macos": "- macOS 15+ Apple Silicon: ad-hoc-signed DMG, not notarized.",
    }
    body = "\n".join([
        release_notes.collect(repository, commit, tag, request),
        "",
        "## Installation",
        "",
        "Verify checksums before installation.",
        "",
        *(descriptions[p] for p in sorted(platforms)),
        "",
        f"Application source: https://github.com/{repository}/tree/{tag}",
        f"Dependency sources: https://github.com/{release.SOURCE_REPOSITORY}/releases/tag/{tag}",
        "",
        "Third-party notices are included in the installers.",
    ])
    for platform, entry in platforms.items():
        if not isinstance(entry, dict) or entry.get("source_delivery_reviewed") is not True:
            raise ValueError("release_platform_review_missing")
        release.verify_source_release(tag, f"SomethingToTellEngine-{version}-{platform}", entry, body, request)

    # Refuse to overwrite a draft or dispatch twice. A partially started draft
    # can be resumed with the individual platform workflows.
    page = 1
    while True:
        releases = request(f"{prefix}/releases?per_page=100&page={page}")
        if any(item.get("tag_name") == tag for item in releases):
            raise ValueError("release_preview_already_exists")
        if len(releases) < 100:
            break
        page += 1
    draft = create(f"{prefix}/releases", {
        "tag_name": tag, "target_commitish": commit,
        "name": tag,
        "body": body, "draft": True, "prerelease": prerelease,
    })
    release_id = draft.get("id") if isinstance(draft, dict) else None
    if (type(release_id) is not int or release_id <= 0 or draft.get("tag_name") != tag
            or draft.get("draft") is not True or draft.get("prerelease") is not prerelease):
        raise ValueError("release_preview_draft_not_created")
    print(f"Release draft {release_id} created for {tag}.", flush=True)
    for platform in sorted(platforms):
        create(f"{prefix}/actions/workflows/{platform}-candidate.yml/dispatches", {
            "ref": tag, "inputs": {"draft_release_id": str(release_id), "expected_commit": commit},
        })
    return release_id


if __name__ == "__main__":
    start(release.ROOT, os.environ)
