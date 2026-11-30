# Python Runtime Notice Index

Only the reviewed index is stored here. It binds package/version/platform
evidence to license-text digests and exact locked source-archive references.
Verbatim third-party texts are not checked into this directory.

Repository-wide policy: dependency license/copyright texts and complete notice
bundles are generated in CI, not committed. Keep metadata, source references,
hashes, generation code and tests in Git. Generated local texts belong in ignored
build output; required reviewed texts still ship inside installers. The root
application LICENSE is a separate, committed document. No new exception is implied
by a dependency's attribution requirement.

Each native candidate workflow collects fresh text into
runtime-notice-evidence.json from the verified raw candidate. CI does not fetch
the historical reports referenced by this index. Preserve fresh reports during
release preparation: temporary CI artifacts are not a permanent notice archive.

The current index includes Psycopg 3.3.9 and is bound to the lockfile from source
commit `cc79331242be5b98609ee6aaff026f180a7dacb1`. Dependency updates require fresh
reports and a regenerated index; never relabel older receipts as new evidence.

To reconstruct standalone text files offline, obtain all three reports matching
third_party/runtime-notice-inputs.json and run from the repository root with the
matching lockfile (the current uv.lock until dependencies change):

```sh
uv run python tools/assemble_runtime_notices.py --lock uv.lock \
  --receipts third_party/runtime-notice-inputs.json \
  --linux /path/linux/runtime-notice-evidence.json \
  --windows /path/windows/runtime-notice-evidence.json \
  --darwin /path/macos/runtime-notice-evidence.json \
  --output /path/to/new-generated-directory
```

The output must not exist. Text bytes, including original line endings, are
verified before writing. New reviewed inputs require updated receipts/index;
do not substitute a current report for a pinned historical report.

This is a source-only notice index, not a complete distribution notice bundle,
verified corresponding source or redistribution approval. Native/interpreter,
installer, frontend/Rust and asset review remain separate gates. No installer
upload is enabled by these files. Missing sources and declarations are explicit
in index.json; package source references do not identify embedded libraries.
