"""Collect opt-in user-facing bullets, never arbitrary PR titles or commit messages."""
import re

CATEGORIES = ("New features", "Improvements", "Bug fixes")
HEADING = "## What's new"
LINK = "[Full changelog]"


def bullets(body):
    """Only take single-line bullets inside the designated Markdown section."""
    active = False
    category = "Improvements"
    fenced = False
    for raw in re.sub(r"<!--.*?-->", "", body or "", flags=re.S).splitlines():
        line = raw.strip()
        if line.startswith(("```", "~~~")):
            fenced = not fenced
        if fenced:
            continue
        if not active:
            active = line.casefold() == "## release notes"
        elif re.match(r"^#{1,2}\s", line) or line.casefold() == "skip":
            break
        elif line.startswith("### "):
            category = next((c for c in CATEGORIES if c.casefold() == line[4:].strip().casefold()), None)
        elif category and line.startswith(("- ", "* ")):
            text = line[2:].strip()
            # PR descriptions can be edited by contributors. Do not copy links,
            # HTML, mentions or multiline formatting into the release.
            if (text and text.isprintable() and len(text) <= 250
                    and not re.search(r"[<>@\[\]`]|https?://|www\.", text, re.I)):
                yield category, text


def collect(repository, commit, tag, request):
    """Match merged PRs by their actual merge commit, not by edit or release dates."""
    prefix = f"repos/{repository}"
    previous = request(f"{prefix}/releases/latest")["tag_name"]
    if not re.fullmatch(r"v\d+\.\d+\.\d+(?:-preview\.\d+)?", previous):
        raise ValueError("release_notes_invalid_base")
    commits = set()
    page = 1
    while True:
        diff = request(f"{prefix}/compare/{previous}...{commit}?per_page=100&page={page}")
        if diff["status"] != "ahead" or not diff["commits"]:
            raise ValueError("release_notes_invalid_range")
        commits.update(item["sha"] for item in diff["commits"])
        if len(commits) == diff["total_commits"]:
            break
        page += 1

    pulls = []
    page = 1
    while True:
        batch = request(f"{prefix}/pulls?state=closed&base=main&per_page=100&page={page}")
        for pr in batch:
            if not pr["merged_at"] or pr["merge_commit_sha"] not in commits:
                continue
            labels = {item["name"].casefold() for item in pr["labels"]}
            if not labels.intersection({"ci", "refactor", "internal", "skip-release-notes"}):
                pulls.append(pr)
        if len(batch) < 100:
            break
        page += 1

    groups = {name: [] for name in CATEGORIES}
    seen = set()
    for pr in sorted(pulls, key=lambda p: p["number"]):
        for category, text in bullets(pr["body"]):
            if text.casefold() not in seen:
                groups[category].append("- " + text)
                seen.add(text.casefold())
    sections = [f"### {name}\n\n" + "\n".join(items) for name, items in groups.items() if items]
    notes = "\n\n".join(sections) or "Maintenance release."
    if len(notes) > 4000:
        raise ValueError("release_notes_too_long")
    url = f"https://github.com/{repository}/compare/{previous}...{tag}"
    return f"{HEADING}\n\n{notes}\n\n{LINK}({url})"


def from_draft(body):
    """Use the frozen draft, not a second query of mutable PR descriptions."""
    header, separator, _ = body.replace("\r\n", "\n").partition(f"\n\n{LINK}(")
    if not separator or not header.startswith(HEADING + "\n\n"):
        raise ValueError("release_notes_invalid_draft")
    notes = header.removeprefix(HEADING + "\n\n").replace("### ", "").strip()
    if not notes or len(notes) > 4000:
        raise ValueError("release_notes_invalid_draft")
    return notes
