/** Guard Tauri's config-relative packaged assets separately from dev commands. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const configDirectory = resolve(root, "apps/desktop/src-tauri");
const config = JSON.parse(readFileSync(resolve(configDirectory, "tauri.conf.json"), "utf8"));

test("public app surfaces use Engine while technical identities stay compatible", () => {
  const name = "Something To Tell Engine";
  assert.equal(config.productName, name);
  assert.equal(config.app.windows[0].title, name);
  assert.equal(config.identifier, "com.somethingtotell.app");
  assert.match(readFileSync(resolve(root, "apps/web/index.html"), "utf8"), /<title>Something To Tell Engine<\/title>/);
  const locales = readFileSync(resolve(root, "apps/web/src/localization/catalogs.ts"), "utf8");
  assert.equal([...locales.matchAll(/"app.name": "Something To Tell Engine"/g)].length, 2);
  assert.doesNotMatch(locales, /"app.name": "Something To Tell"/);
  for (const icon of ["apps/web/public/app-icon.svg", "apps/desktop/src-tauri/icons/icon.svg"]) {
    assert.ok(readFileSync(resolve(root, icon), "utf8").includes(`aria-label="${name} branching dialogue icon"`));
  }
});

test("production CSP restricts scripts/connections and grants only local core capabilities", () => {
  const security = config.app.security;
  assert.match(security.csp, /script-src 'self'/);
  assert.doesNotMatch(security.csp, /unsafe-eval|https?:\/\/\*/);
  assert.match(security.csp, /connect-src 'self' ipc: http:\/\/ipc.localhost http:\/\/127\.0\.0\.1:\*/);
  assert.match(security.csp, /object-src 'none'/);
  assert.deepEqual(security.capabilities.map(item => item.windows), [["main"]]);
  assert.deepEqual(security.capabilities.flatMap(item => item.permissions), ["core:default"]);
});

test("packaged frontend assets resolve from the Tauri configuration directory", () => {
  assert.equal(resolve(configDirectory, config.build.frontendDist), resolve(root, "apps/web/dist"));
});

test("the desktop prebuild produces the same web workspace used by packaging", () => {
  // Tauri executes prebuild from the desktop package, not from src-tauri.
  const command = config.build.beforeBuildCommand;
  assert.equal(command, "pnpm --dir ../web build");
  const web = JSON.parse(readFileSync(resolve(root, "apps/web/package.json"), "utf8"));
  assert.match(web.scripts.build, /vite build/);
});

test("Windows checks external x64 VC runtime before installation and opens only Microsoft's page", () => {
  assert.deepEqual(config.bundle.windows.nsis.languages, ["English", "Russian"]);
  const hook = readFileSync(resolve(configDirectory, config.bundle.windows.nsis.installerHooks), "utf8");
  assert.match(hook, /!macro NSIS_HOOK_PREINSTALL\s+Call STT_CheckVCRuntime/);
  assert.match(hook, /\$WINDIR\\Sysnative/);
  assert.match(hook, /VersionCompare\} \$R0 "14\.40\.33810\.0"/);
  assert.match(hook, /IntOp \$R4 \$R1 >> 16\s+;[^\n]*\n\s*IntOp \$R4 \$R4 & 0xFFFF/);
  for (const dll of ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll"]) {
    assert.ok(hook.includes(`!insertmacro STT_CHECK_VC_DLL "${dll}"`));
  }
  assert.match(hook, /LangString STT_VC_RUNTIME_REQUIRED 1033/);
  assert.match(hook, /LangString STT_VC_RUNTIME_REQUIRED 1049/);
  const silent = hook.indexOf("IfSilent stt_vc_runtime_exit");
  assert.ok(silent > 0 && silent < hook.indexOf("MessageBox"));
  assert.match(hook, /MB_YESNO\|MB_DEFBUTTON2/);
  assert.match(hook, /ExecShell "open" "https:\/\/learn\.microsoft\.com\/en-us\/cpp\/windows\/latest-supported-vc-redist"/);
  assert.match(hook, /SetErrorLevel 1603\s+Quit/);
  assert.doesNotMatch(hook, /ExecWait|NSISdl|inetc|URLDownloadToFile|WriteReg/);
  assert.match(hook, /!define MUI_LICENSEPAGE_CHECKBOX\s/);
  assert.match(hook, /MUI_LICENSEPAGE_CHECKBOX_TEXT "\$\(STT_WEBVIEW2_ACCEPT\)"/);
  assert.match(hook, /IfSilent stt_webview_terms_required/);
  assert.match(hook, /GetOptions\} \$R0 "\/P"/);
  assert.match(hook, /GetOptions\} \$R0 "\/ACCEPTWEBVIEW2TERMS="/);
  assert.match(hook, /StrCpy \$R1 ""\s+\$\{GetOptions\} \$R0 "\/ACCEPTWEBVIEW2TERMS=" \$R1\s+IfErrors stt_webview_terms_rejected/);
  assert.match(hook, /StrCmp \$R1 "1" stt_webview_terms_done/);
  assert.match(hook, /Section "-STT_WebviewTerms"\s+Call STT_CheckUnattendedWebviewTerms\s+SectionEnd/);
  assert.doesNotMatch(hook, /!macro NSIS_HOOK_PREINSTALL[\s\S]*Call STT_CheckUnattendedWebviewTerms/);
});
