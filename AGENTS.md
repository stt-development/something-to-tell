# Coding agent instructions

Read [README.md](README.md) and [CONTRIBUTION.md](CONTRIBUTION.md) before
editing. Work from the repository root. Inspect the working tree and preserve
unrelated edits. Keep each change focused on the requested behavior.

## Where to work

- `apps/web/src`: React and TypeScript UI. Reuse existing controls, store
  actions and runtime clients. Keep English and Russian labels aligned.
- `services/runtime/stt_runtime`: Python runtime. Keep rule evaluation, command
  validation and persistence here. Use the existing session and ownership
  checks for writes. Database changes belong in `services/runtime/migrations`.
- `packages/contracts`: shared schemas and fixtures. When changing a wire
  format, update both producers and consumers and test compatibility.
- `apps/desktop/src-tauri`: desktop shell and runtime lifecycle. Keep the
  packaged runtime boundary distinct from the development server.
- `docs/guides`: bilingual, offline help. Explain user actions, not implementation
  details. Keep article links and the catalog in sync.

## Preserve project behavior

- Narrative is the default. Do not require game rules for existing stories.
- Playback and Playtest are temporary. GM actions belong to one party and
  its pinned adventure. Retrying an accepted command must not reroll dice,
  grant rewards twice or replay entry effects.
- Save As copies the adventure, not private sessions. Never expose private
  notes, rolls or journals in authoring exports, AI requests or diagnostics.
- Use disposable fixtures, not a user's project or database. Never remove a
  lock to make a test pass. Do not print secrets or commit generated bundles.

## Verify and report

Use the locked toolchain documented in the README. Add focused regression tests
and explain non-obvious invariants in code comments. Run the relevant checks
in [CONTRIBUTION.md](CONTRIBUTION.md#choose-checks), then `pnpm verify:public`
for broad changes. For UI workflows, run the affected Playwright scenarios
against local test servers. For storage changes, exercise save, close and
reopen on SQLite and disposable PostgreSQL.

Review the diff, report tests run and identify anything unverified. Do not
weaken assertions or bypass validation to get green CI. Do not push, merge,
tag, publish, sign builds or modify credentials without explicit authorization.
