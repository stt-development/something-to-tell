# Contributing to Something To Tell Engine

You can help by reporting a broken story branch, improving a guide, translating
a control, adding a test or submitting code. For a change to the project format,
game rules or export behavior, open an issue first with a small example of the
behavior you want.

## Report a problem

Search [existing issues](https://github.com/stt-development/something-to-tell/issues)
first. Include the app version or commit, operating system, project mode,
storage type, steps to reproduce, expected result and actual result.

For a tabletop issue, say whether it happened in Playback, Playtest or GM mode.
A manual die face and the character's modifier are more useful than just the
total. For example: “In The Sunken Keep, Lyra rolled 11 with +4 against 15.
I expected the bridge to open, but got the crypt route.”

Use a minimal fictional example. Do not upload a workspace, database, backup,
private GM journal, credentials or provider requests. Redact personal paths
and identifying details from screenshots and logs.

## Work on a change

1. Fork the repository, clone your fork and create a topic branch from the
   current `main`. Keep unrelated fixes in separate pull requests.
2. Follow [Development](README.md#development) to install the locked dependencies
   and run the runtime and frontend. Use a disposable project for testing.
3. For a bug, add a regression test that fails before the fix. For a feature,
   cover the expected behavior and a meaningful failure case. Comment on
   non-obvious decisions, especially around persistence and recovery.
4. Keep English and Russian UI text in sync. Update the [user guides](docs/guides/README.md)
   when a workflow changes. New topics need both language files and a matching
   entry in [catalog.json](docs/guides/catalog.json).
5. Include only changes needed for the task. Do not commit generated installers,
   dependency license bundles, personal settings or signing material.

## Choose checks

Run commands from the repository root. Start with the area you changed:

| Change | Example |
| --- | --- |
| Graph editing | `pnpm --dir apps/web exec vitest run src/state/graphStore.test.ts` |
| Web types | `pnpm web:typecheck` |
| Guides | `pnpm guides:check:public` |
| Campaigns | `uv run pytest services/runtime/tests/test_keep_campaigns.py -q` |
| Desktop shell | `pnpm desktop:config:test` and `cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` |

Run `pnpm verify:public` for the public repository checks. Browser tests are
separate. With the runtime and web dev server running, install Chromium once
and run a focused scenario:

```bash
pnpm --dir apps/web exec playwright install chromium
pnpm --dir apps/web exec playwright test e2e/keep.spec.ts --workers=1
```

Use `pnpm web:test:e2e` for the browser suite. PostgreSQL integration tests
need `STT_TEST_POSTGRES_URL` on a disposable test server with permission to
create test databases. Never use a production database. Report skipped checks
or unavailable compilers explicitly.

## Submit a pull request

Target `main` and fill in the [PR template](.github/pull_request_template.md).
Describe the problem, the change and how you verified it. Include a screenshot
for visual changes and call out any migration or compatibility impact.
Under **Release notes**, use short English bullets under the relevant heading.
For internal-only changes, put `Skip` on its own line instead.

Review the [project license](LICENSE). Only submit material you have the right
to share. For third-party content, include its origin, license, attribution and
any modifications. Do not include proprietary rulebooks or artwork.
