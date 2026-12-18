"""Only selected PR notes from the tagged range reach the desktop and GitHub."""
import pytest

from tools import release_notes as notes


def pull(number, sha, body, labels=(), merged=True):
    return {"number": number, "merge_commit_sha": sha, "body": body,
            "labels": [{"name": name} for name in labels], "merged_at": "today" if merged else None}


def collect(pulls):
    # Put the relevant merge on page two in both APIs.
    def request(endpoint):
        if endpoint.endswith("/releases/latest"):
            return {"tag_name": "v0.2.0"}
        if "/compare/" in endpoint:
            assert "/compare/v0.2.0...abc?" in endpoint
            ids = ["abc"] if endpoint.endswith("page=2") else [str(i) for i in range(100)]
            return {"status": "ahead", "commits": [{"sha": sha} for sha in ids], "total_commits": 101}
        assert "/pulls?state=closed&base=main" in endpoint
        if endpoint.endswith("page=1"):
            return [pull(i, "old", "## Release notes\n- Old change") for i in range(100)]
        return pulls

    return notes.collect("owner/app", "abc", "v0.2.1", request)


def test_collect_filters_by_commit_and_category_and_deduplicates():
    body = ("## Summary\n- Private implementation\n## Release notes\r\n"
            "<!-- template -->\n### Bug fixes\n- Fixed selection.\n### Internal\n- CI\n"
            "## Testing\n- Slow tests")
    result = collect([pull(24, "abc", body),
                      pull(23, "1", "## Release notes\n- Faster start.\n- Faster start."),
                      pull(22, "2", "## Release notes\n- Closed only", merged=False)])
    assert result.endswith("[Full changelog](https://github.com/owner/app/compare/v0.2.0...v0.2.1)")
    assert notes.from_draft(result.replace("\n", "\r\n")) == (
        "Improvements\n\n- Faster start.\n\nBug fixes\n\n- Fixed selection.")


@pytest.mark.parametrize("label", ["ci", "Internal", "skip-release-notes", "refactor"])
def test_internal_only_release_uses_fallback(label):
    result = collect([pull(24, "abc", "## Release notes\n- Build details", [label]),
                      pull(25, "2", "## Release notes\nSkip"),
                      pull(26, "3", None)])
    assert notes.from_draft(result) == "Maintenance release."


def test_ignore_embedded_examples_mentions_and_external_links():
    body = ("~~~\n## Release notes\n- Example\n~~~\n## Release notes\n"
            "- @mention\n- <img>\n- https://example.org\n- [link](x)\n"
            "### New features\n* New map.")
    assert list(notes.bullets(body)) == [("New features", "New map.")]


def test_malformed_snapshot_fails_closed():
    with pytest.raises(ValueError, match="invalid_draft"):
        notes.from_draft("Installation details only")
