// Copies a reviewed working-tree snapshot, never Git history, caches or internal docs.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, chmodSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const digest = contents => createHash("sha256").update(contents).digest("hex");

export function isPublicSourcePath(path) {
  const parts = path.split("/");
  if (isAbsolute(path) || path.includes("\\") || parts.some(part => !part || part === "." || part === ".." || part.toLowerCase() === ".git")) return false;
  // Ignore rules alone cannot protect a mistakenly force-added signing folder.
  if (parts.some(part => part.toLowerCase() === ".release-signing")) return false;
  if (parts.some(part => part === "AGENTS.md" || part === "narrative_graph_agent_system_master_plan.md")) return false;
  return parts[0] !== "docs" || (parts[1] === "guides" && parts.length > 2);
}

export function publicReadme() {
  return `# Something To Tell Engine

*Visual authoring for branching stories*

Write branching stories, test choices and run tabletop adventures offline.
Choose a project mode when you create a project:

- **Narrative** (default): write dialogue and quests, connect story branches and
  explore them in Playback. Try **Project Aurora · Gate**.
- **Tabletop RPG** (v0.4.0): add character sheets, checks and dice to the same
  story tools. Run the adventure for separate parties in **GM mode**.
  Try **The Sunken Keep**.

## Download

[Download the latest desktop release](https://github.com/stt-development/something-to-tell/releases/latest).
Choose the file for your system under **Assets** and verify its checksum before installation.
The desktop app includes its own runtime. You do not need to build from source or start a server.

| Platform | File | Installation notes |
| --- | --- | --- |
| Windows 11 x64 | **.exe** | Self-signed installer. Install the [Visual C++ v14 Redistributable (x64)](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist) separately. The installer downloads WebView2 if needed. |
| macOS 15+ on Apple Silicon | **.dmg** | Ad-hoc signed, not notarized. |
| Ubuntu Desktop 26.10 x86_64 | **.AppImage** | Requires FUSE. Make the file executable before opening it. |

See the [release history](https://github.com/stt-development/something-to-tell/releases)
for earlier versions and release notes. The main branch may include changes not yet in a release.

## Tabletop RPG and GM Mode

In the v0.4.0 desktop app, choose **The Sunken Keep** under **Editable examples**.
Open **GM mode** and select **Bell Wardens**. Choose **Approach the knight**,
then **Defend the village's claim**. With Lyra, select **Manual**, enter **11**
and choose **Calculate**. Her +4 meets the target of 15 and opens the bridge.
Try **10** with **Lantern Guard** to discover the crypt instead.

To build your own adventure, choose **Create → Tabletop RPG → System builder**.
Start with Basic d20, a 5e (2024) subset or a custom system. Define resources
and skills, then attach checks to transitions, dialogue choices or quest branches.
Use physical dice or roll in the app.

**Playback** and **Playtest** are rehearsals. In **GM mode**, confirmed actions
are saved per party, including rolls, inventory changes and encounter turns.
Resume the same party to continue. **Save As** copies the adventure without
private runs, journals or GM notes.

- [Run The Sunken Keep](docs/guides/sunken-keep.en.md) / [Как провести The Sunken Keep](docs/guides/sunken-keep.ru.md)
- [Build a game system](docs/guides/game-system.en.md) / [Создание игровой системы](docs/guides/game-system.ru.md)
- [Create an adventure with checks](docs/guides/game-checks.en.md) / [Приключение с проверками](docs/guides/game-checks.ru.md)

## In Action

**Connect story elements by dragging between nodes**

![Connecting narrative nodes in Something To Tell Engine](docs/guides/assets/demos/connect-nodes.gif)

<details>
<summary>Create and arrange nodes</summary>

![Creating and arranging narrative nodes](docs/guides/assets/demos/create-nodes.gif)

</details>

<details>
<summary>Write in Story view</summary>

![Editing story text and following an expanded story flow](docs/guides/assets/demos/story-view.gif)

</details>

<details>
<summary>Explore branches in Flow view</summary>

![Exploring branching transitions in Flow view](docs/guides/assets/demos/flow-view.gif)

</details>

Video versions: [Create nodes (WebM)](docs/guides/assets/demos/create-nodes.webm) |
[Connect nodes (WebM)](docs/guides/assets/demos/connect-nodes.webm) |
[Story view (WebM)](docs/guides/assets/demos/story-view.webm) |
[Flow view (WebM)](docs/guides/assets/demos/flow-view.webm).

## Write And Test A Story

- Arrange Characters, Scenes, Locations, Dialogue, Quests, Items and story facts.
- Connect story steps and reusable flows, then read them as text or try branches
  in Playback.
- Check consistency and the impact of changes; review optional AI-assisted fixes
  and style recommendations before applying them.
- Save locally, or use a configured PostgreSQL database with one active writer.
- Preview and export JSON, YAML, Ink and Yarn Spinner.

The interface and user guides are available in English and Russian. Open **?**
in the project header or **User guides** on the startup screen. Guides and images
are bundled with the frontend, with no online documentation service required.

## User Guides

- [All topics, English and Russian](docs/guides/README.md)
- [Your first story](docs/guides/getting-started.en.md) /
  [Первая история](docs/guides/getting-started.ru.md)
- [Projects and saving](docs/guides/projects.en.md) /
  [Проекты и сохранение](docs/guides/projects.ru.md)
- [Export](docs/guides/export.en.md) /
  [Экспорт](docs/guides/export.ru.md)

## Contributing

See [CONTRIBUTION.md](CONTRIBUTION.md) for issue reports, focused tests and pull requests.

## Development

Requirements: Node.js 22, pnpm 10.15.0, Python 3.13 with uv, and Rust with the
platform prerequisites for Tauri 2. Use the checked-in lockfiles.

\`\`\`bash
pnpm install --frozen-lockfile
uv sync --all-extras --locked
\`\`\`

Start the local backend in one terminal:

\`\`\`bash
pnpm runtime:dev
\`\`\`

In another terminal, choose the browser frontend **or** the Tauri development app:

\`\`\`bash
pnpm web:dev
# Alternatively: pnpm desktop:dev
\`\`\`

The browser frontend uses http://127.0.0.1:1420 and the local backend uses
http://127.0.0.1:8719. The Tauri development command starts its own frontend;
do not start both frontend commands on the same port. Browser and Tauri development
require the backend separately. Pull request builds verify packaging but do not
publish installers. Download desktop packages from GitHub Releases.

## Tests

The public aggregate runs source/dependency guards, desktop configuration,
backend tests, guide content checks, frontend tests, type checking and build:

\`\`\`bash
pnpm verify:public
\`\`\`

Individual commands:

\`\`\`bash
pnpm web:typecheck
pnpm web:test
pnpm web:build
pnpm runtime:test:public
cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
\`\`\`

Browser workflows use Playwright and require the backend/frontend to be running:

\`\`\`bash
pnpm --dir apps/web exec playwright install chromium
pnpm web:test:e2e
\`\`\`

Database integration tests require a disposable PostgreSQL instance; exporter
compiler tests require the relevant Ink/Yarn compiler. Missing prerequisites
must not be interpreted as passing integration coverage. The public aggregate
explicitly excludes only private-document checks: application-map/phase-loop
references, original-example provenance, and Python tests marked
\`internal_documentation\` for archived reports or specification parity.
Functional Python/TypeScript wire-contract tests remain included. The unfiltered
\`verify:foundation\` command additionally requires the private documentation tree.
Performance tools and fixtures are included but are not part of release test runs.

## Project Data

Every editable project owns a local .narrative folder, including when its active
storage is PostgreSQL. Local projects work offline; remote storage requires its
database connection. Each remote project permits one active writer at a time.
Save As creates a portable local copy; export files are not complete project backups.
Keep personal project folders, credentials, environments and generated artifacts
out of source control. Large-project responsiveness remains subject to practical
limits; do not assume certification for a particular project size.

## Repository Layout

- apps/desktop: Tauri desktop shell.
- apps/web: React frontend and browser tests.
- services/runtime: Python backend, migrations and tests.
- packages/contracts: shared contracts.
- docs/guides: bilingual user documentation and screenshots.
- fixtures: reproducible test/example data.

## License

The original application source code is licensed under the GNU General Public
License, version 3 or (at your option) any later version
(SPDX-License-Identifier: GPL-3.0-or-later). See [LICENSE](LICENSE).
Third-party components retain their own licenses and notices.

Dependency license texts and complete notice bundles must be generated in CI and
included in reviewed installer/release output, not committed as a corpus in Git.
Git keeps metadata, source links, hashes and generation code; the application's
own LICENSE remains committed.

Commercial use and
redistribution are permitted under the license; distributed derivative versions
must meet its corresponding-source and licensing requirements. No warranty is
provided except where applicable law requires otherwise.

Using the application does not by itself put your independently authored stories,
dialogue, projects or other original output under this application's license.
Included third-party material remains subject to its own terms. The license
declaration does not replace a dependency and asset license audit.
`;
}

/** Preflight every file/conflict before writing; a partial copy can be safely retried. */
export function exportPublicSource({ source = ROOT, target, write = false }) {
  const sourceRoot = realpathSync(source), targetRoot = realpathSync(target);
  if (sourceRoot === targetRoot || sourceRoot.startsWith(targetRoot + sep) || targetRoot.startsWith(sourceRoot + sep)) throw new Error("Source and target must be separate repositories");
  if (!lstatSync(resolve(targetRoot, ".git")).isDirectory()) throw new Error("Target must have its own Git directory");
  const candidates = [...new Set(execFileSync("git", ["-C", sourceRoot, "ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean))].sort();
  const paths = candidates.filter(isPublicSourcePath);
  const entries = paths.map(path => {
    const input = resolve(sourceRoot, path), output = resolve(targetRoot, path);
    if (!lstatSync(input).isFile() || lstatSync(input).isSymbolicLink()) throw new Error(`Not a regular source file: ${path}`);
    const content = path === "README.md" ? Buffer.from(publicReadme()) : readFileSync(input);
    return { path, input, output, content, sha256: digest(content), mode: lstatSync(input).mode & 0o777 };
  });
  const expected = new Map(entries.map(entry => [entry.path, entry]));
  function existingFiles(directory) {
    for (const name of readdirSync(directory)) {
      if (directory === targetRoot && name === ".git") continue;
      const path = resolve(directory, name), stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error(`Target contains symlink: ${path}`);
      if (stat.isDirectory()) existingFiles(path);
      else {
        const key = relative(targetRoot, path).split(sep).join("/");
        const entry = expected.get(key);
        if (!entry || digest(readFileSync(path)) !== entry.sha256) throw new Error(`Target has unrelated or differing data: ${key}`);
      }
    }
  }
  existingFiles(targetRoot);
  if (write) {
    for (const entry of entries) {
      if (!existsSync(entry.output)) {
        mkdirSync(dirname(entry.output), { recursive: true });
        if (entry.path === "README.md") writeFileSync(entry.output, entry.content, { flag: "wx" });
        else copyFileSync(entry.input, entry.output, constants.COPYFILE_EXCL);
        chmodSync(entry.output, entry.mode);
      }
      if (digest(readFileSync(entry.output)) !== entry.sha256) throw new Error(`Copy verification failed: ${entry.path}`);
    }
  }
  return {
    mode: write ? "copied-and-byte-verified" : "dry-run",
    files: entries.length, excluded: candidates.length - entries.length,
    bytes: entries.reduce((sum, entry) => sum + entry.content.length, 0),
    tree_sha256: digest(entries.map(entry => `${entry.path}\0${entry.sha256}\0${entry.mode}`).join("\n")),
    source_commit: execFileSync("git", ["-C", sourceRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    readme: "public replacement; all other selected files retain current working-tree bytes",
    history_copied: false, remote_push: false
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length < 1 || args.length > 2 || (args[1] && args[1] !== "--write")) throw new Error("Usage: node tools/public-source-export.mjs TARGET [--write]");
  console.log(JSON.stringify(exportPublicSource({ target: args[0], write: args[1] === "--write" }), null, 2));
}
