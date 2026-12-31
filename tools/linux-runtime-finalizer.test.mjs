// Synthetic AppDirs test byte preservation; no native Linux tooling is simulated.
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { finalizeLinuxRuntime } from "./linux-runtime-finalizer.mjs";

const sha = value => createHash("sha256").update(value).digest("hex");

function fixture() {
  const root = fs.mkdtempSync(join(tmpdir(), "stt-linux-finalizer-"));
  const candidate = join(root, "staging/runtime");
  const names = ["pyproject.toml", "uv.lock", "services/runtime/desktop_entry.py",
    "fixtures/projects/the-sunken-keep.v1.json", "fixtures/projects/the-sunken-keep.png",
    "services/runtime/alembic.ini", "services/runtime/scripts/build_desktop_runtime.py",
    "services/runtime/migrations/env.py", "services/runtime/stt_runtime/app.py"];
  for (const name of names) {
    fs.mkdirSync(dirname(join(root, name)), { recursive: true });
    fs.writeFileSync(join(root, name), name);
  }
  const executable = process.platform === "win32" ? "stt-runtime.exe" : "stt-runtime";
  fs.mkdirSync(candidate, { recursive: true });
  fs.writeFileSync(join(candidate, executable), "verified", { mode: 0o755 });
  const appdir = join(root, "packages/Input With Spaces.AppDir");
  const runtime = join(appdir, "usr/lib/Product With Spaces/runtime");
  fs.mkdirSync(runtime, { recursive: true });
  fs.writeFileSync(join(runtime, executable), "rewritten-by-linuxdeploy");
  fs.writeFileSync(join(appdir, "AppRun"), "shell frontend", { mode: 0o755 });
  const manifest = { schema_version: 1,
    system: { darwin: "Darwin", linux: "Linux", win32: "Windows" }[process.platform], machine: process.arch,
    lock_sha256: sha("uv.lock"), sources: names.map(path => ({ path, sha256: sha(path) })),
    files: [{ path: executable, bytes: 8, sha256: sha("verified") }] };
  return { root, candidate, appdir, manifest, executable, runtime };
}

test("restores canonical runtime into fresh AppDir without changing either input", () => {
  const f = fixture();
  try {
    const result = finalizeLinuxRuntime({ ...f, source: f.root });
    assert.notEqual(result.appdir, f.appdir);
    assert.equal(fs.readFileSync(join(result.runtime, f.executable), "utf8"), "verified");
    assert.equal(fs.readFileSync(join(f.candidate, f.executable), "utf8"), "verified");
    assert.equal(fs.readFileSync(join(f.runtime, f.executable), "utf8"), "rewritten-by-linuxdeploy");
    assert.equal(fs.readFileSync(join(result.appdir, "AppRun"), "utf8"), "shell frontend");
    if (process.platform !== "win32") assert.ok(fs.statSync(join(result.runtime, f.executable)).mode & 0o111);
    assert.equal(result.runtime_relative_path, relative(f.appdir, f.runtime));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test("rejects changed canonical source before copying", () => {
  const f = fixture();
  try {
    fs.writeFileSync(join(f.candidate, f.executable), "tampered");
    assert.throws(() => finalizeLinuxRuntime({ ...f, source: f.root }), /runtime_bundle_content_changed/);
    assert.equal(fs.existsSync(join(f.root, "build")), false);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test("makes the wrapped GTK launcher executable by non-owners only in the final AppDir", { skip: process.platform === "win32" }, () => {
  const f = fixture();
  try {
    const wrapped = join(f.appdir, "AppRun.wrapped");
    fs.writeFileSync(wrapped, "native launcher");
    fs.chmodSync(wrapped, 0o770);
    const result = finalizeLinuxRuntime({ ...f, source: f.root });
    const packaged = join(result.appdir, "AppRun.wrapped");
    assert.equal(fs.statSync(wrapped).mode & 0o777, 0o770);
    assert.equal(fs.statSync(packaged).mode & 0o777, 0o755);
    assert.equal(fs.readFileSync(packaged, "utf8"), "native launcher");
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test("does not chmod a symlink posing as the wrapped launcher", { skip: process.platform === "win32" }, () => {
  const f = fixture();
  try {
    const outside = join(f.root, "outside");
    fs.writeFileSync(outside, "unrelated");
    fs.chmodSync(outside, 0o600);
    fs.symlinkSync(outside, join(f.appdir, "AppRun.wrapped"));
    assert.throws(() => finalizeLinuxRuntime({ ...f, source: f.root }), /linux_appdir_wrapped_launcher_invalid/);
    assert.equal(fs.statSync(outside).mode & 0o777, 0o600);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test("keeps Wayland paired with host Mesa without touching the runtime or input AppDir", () => {
  const f = fixture();
  try {
    const files = [
      "usr/lib/libwayland-client.so.0",
      "usr/lib/libwayland-egl.so.1.23.0",
      "usr/lib/x86_64-linux-gnu/libwayland-server.so.0",
      "usr/lib/x86_64-linux-gnu/libwayland-cursor.so",
    ];
    for (const path of files) {
      fs.mkdirSync(dirname(join(f.appdir, path)), { recursive: true });
      fs.writeFileSync(join(f.appdir, path), "bundled Wayland");
    }
    const alias = "usr/lib/libwayland-egl.so.1";
    if (process.platform !== "win32") {
      fs.symlinkSync("libwayland-egl.so.1.23.0", join(f.appdir, alias));
      files.push(alias);
    }
    const unrelated = "usr/lib/libwayland-egl-backend.so.1";
    fs.writeFileSync(join(f.appdir, unrelated), "different library");
    const result = finalizeLinuxRuntime({ ...f, source: f.root });
    for (const path of files) {
      assert.equal(fs.existsSync(join(f.appdir, path)), true);
      assert.throws(() => fs.lstatSync(join(result.appdir, path)), { code: "ENOENT" });
    }
    assert.equal(fs.readFileSync(join(result.appdir, unrelated), "utf8"), "different library");
    assert.equal(fs.readFileSync(join(result.runtime, f.executable), "utf8"), "verified");
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test("rejects a copy race instead of adopting changed output hashes", () => {
  const f = fixture();
  const copy = fs.cpSync;
  try {
    fs.cpSync = (input, output, options) => {
      copy(input, output, options);
      if (input === fs.realpathSync(f.candidate)) fs.writeFileSync(join(output, f.executable), "tampered");
    };
    syncBuiltinESMExports();
    assert.throws(() => finalizeLinuxRuntime({ ...f, source: f.root }), /runtime_bundle_content_changed/);
  } finally {
    fs.cpSync = copy;
    syncBuiltinESMExports();
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test("rejects runtime symlinks before writing a fresh AppDir", { skip: process.platform === "win32" }, () => {
  const f = fixture();
  try {
    fs.rmSync(f.runtime, { recursive: true });
    fs.symlinkSync(f.candidate, f.runtime);
    assert.throws(() => finalizeLinuxRuntime({ ...f, source: f.root }), /linux_appdir_directory_invalid/);
    assert.equal(fs.existsSync(join(f.root, "build")), false);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test("relocates internal absolute metadata aliases without altering the input link", { skip: process.platform === "win32" }, () => {
  const f = fixture();
  try {
    fs.symlinkSync(join(f.appdir, "AppRun"), join(f.appdir, ".DirIcon"));
    const result = finalizeLinuxRuntime({ ...f, source: f.root });
    assert.equal(fs.readlinkSync(join(result.appdir, ".DirIcon")), "AppRun");
    assert.equal(fs.readlinkSync(join(f.appdir, ".DirIcon")), join(f.appdir, "AppRun"));
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});

test("a copied ancestor cannot redirect runtime replacement outside fresh output", { skip: process.platform === "win32" }, () => {
  const f = fixture();
  const copy = fs.cpSync;
  const outside = join(f.root, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(join(outside, "sentinel"), "untouched");
  try {
    fs.cpSync = (input, output, options) => {
      copy(input, output, options);
      if (input === fs.realpathSync(f.appdir)) {
        const owner = join(output, "usr/lib/Product With Spaces");
        fs.rmSync(owner, { recursive: true });
        fs.symlinkSync(outside, owner);
      }
    };
    syncBuiltinESMExports();
    assert.throws(() => finalizeLinuxRuntime({ ...f, source: f.root }), /linux_appdir_directory_invalid/);
    assert.equal(fs.readFileSync(join(outside, "sentinel"), "utf8"), "untouched");
  } finally {
    fs.cpSync = copy;
    syncBuiltinESMExports();
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});
