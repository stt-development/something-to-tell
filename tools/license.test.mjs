// Protect the agreed GPL version choice and the verbatim standard license text.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("dependency legal payloads stay generated rather than committed", () => {
  // Scan only the metadata tree, including new files, without requiring Git
  // history in a source archive. Ignored build output stays outside this tree.
  const files = readdirSync(new URL("third_party/", root), { recursive: true })
    .map(path => "third_party/" + path.toString().replaceAll("\\", "/"));
  if (existsSync(new URL("THIRD_PARTY_NOTICES.md", root))) files.push("THIRD_PARTY_NOTICES.md");
  const isPayload = path => path === "THIRD_PARTY_NOTICES.md"
    || /^third_party\/(?:notice-texts|distribution-notices)\//.test(path)
    || /\.(?:txt|rst|html)$/i.test(path)
    || /\/(?:LICENSE|LICENCE|COPYING|COPYRIGHT)(?:[._-]|$)/i.test(path);
  assert.ok(["THIRD_PARTY_NOTICES.md", "third_party/notice-texts/abc.txt", "third_party/package/LICENSE.md"].every(isPayload));
  assert.ok(!["third_party/runtime-notice-inputs.json", "third_party/python-runtime-notices/index.json", "third_party/python-runtime-notices/README.md"].some(isPayload));
  const forbidden = files.filter(isPayload);
  assert.equal(forbidden.length, 0, `Generate legal texts in CI, not Git: ${forbidden.slice(0, 8).join(", ")}`);
});

test("application packages agree on GPL-3.0-or-later without enabling registry publication", () => {
  for (const file of ["package.json", "apps/web/package.json", "apps/desktop/package.json", "packages/contracts/package.json"]) {
    const manifest = JSON.parse(readFileSync(new URL(file, root), "utf8"));
    assert.equal(manifest.license, "GPL-3.0-or-later", file);
    assert.equal(manifest.private, true, file);
  }
});

test("LICENSE preserves the retrieved standard GPL text and README declares the later-version choice", () => {
  const license = readFileSync(new URL("LICENSE", root));
  assert.equal(createHash("sha256").update(license).digest("hex"), "fb981668c18a279e285fc4d83fba1e836cc84dd4daa73c9697d3cfd2d8aca6e0");
  const readme = readFileSync(new URL("README.md", root), "utf8");
  assert.match(readme, /SPDX-License-Identifier: GPL-3\.0-or-later/);
  assert.match(readme, /Third-party components retain their own licenses/);
  assert.match(readme, /does not by itself put your independently authored stories/);
});
