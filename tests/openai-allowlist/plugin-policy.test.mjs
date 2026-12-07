import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { isSelectable } from "../../.agents/plugins/openai-allowlist/policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PLUGIN_DIR = join(ROOT, ".agents", "plugins", "openai-allowlist");
const CODE = readFileSync(join(PLUGIN_DIR, "index.ts"), "utf8");
// Comments explain why remove() is avoided; only executable lines matter.
const EXECUTABLE_CODE = CODE.split("\n")
  .filter((line) => !line.trimStart().startsWith("//"))
  .join("\n");
const README = readFileSync(join(PLUGIN_DIR, "README.md"), "utf8");

const ALLOWED = new Set(["luna-latest-272", "terra-latest-272"]);

test("whitelist mode: only the two stable aliases stay selectable", () => {
  const denied = new Set();
  assert.equal(isSelectable("luna-latest-272", ALLOWED, denied), true);
  assert.equal(isSelectable("terra-latest-272", ALLOWED, denied), true);
  assert.equal(isSelectable("gpt-6-luna", ALLOWED, denied), false);
  assert.equal(isSelectable("gpt-6.1-terra", ALLOWED, denied), false);
  assert.equal(isSelectable("gpt-6.2-sol-fast", ALLOWED, denied), false);
  assert.equal(isSelectable("some-future-model", ALLOWED, denied), false);
});

test("blacklist mode: empty ALLOWED allows all except DENIED", () => {
  const allowAll = new Set();
  const denied = new Set(["gpt-6-luna-fast", "luna-latest-272"]);
  assert.equal(isSelectable("gpt-6.2-sol", allowAll, denied), true);
  assert.equal(isSelectable("some-future-model", allowAll, denied), true);
  assert.equal(isSelectable("gpt-6-luna-fast", allowAll, denied), false);
  assert.equal(isSelectable("luna-latest-272", allowAll, denied), false);
});

test("DENIED wins in whitelist mode", () => {
  const denied = new Set(["terra-latest-272"]);
  assert.equal(isSelectable("luna-latest-272", ALLOWED, denied), true);
  assert.equal(isSelectable("terra-latest-272", ALLOWED, denied), false);
});

test("the transform disables via enabled=false, never remove(), scoped to openai", () => {
  assert.match(CODE, /const PROVIDER = "openai"/);
  assert.match(CODE, /await ctx\.model\.transform\(/);
  assert.match(CODE, /import \{ isSelectable \} from "\.\/policy\.mjs"/);
  assert.match(CODE, /editor\.list\(PROVIDER\)/);
  assert.match(CODE, /if \(isSelectable\(model\.id, ALLOWED, DENIED\)\) continue/);
  assert.match(CODE, /editor\.update\(model\.providerID, model\.id, \(draft\) => \{/);
  assert.match(CODE, /draft\.enabled = false/);
  assert.doesNotMatch(EXECUTABLE_CODE, /editor\.remove\(/);
});

test("the coded allowlist matches the aliases the tests expect", () => {
  const match = CODE.match(/const ALLOWED = new Set\(\[([^\]]+)\]\)/);
  assert.ok(match, "ALLOWED set must be a literal new Set([...])");
  const ids = match[1].match(/"[^"]+"/g).map((s) => s.slice(1, -1));
  assert.deepEqual(ids, ["luna-latest-272", "terra-latest-272"]);
});

test("README documents repo loading, not a copied template", () => {
  assert.match(README, /"plugins"/);
  assert.match(README, /\.agents\/plugins\/openai-allowlist/);
  assert.match(README, /no machine copy/);
  assert.match(README, /no symlink/);
  assert.match(README, /git pull/);
  assert.match(README, /ALLOWED/);
  assert.match(README, /DENIED/);
});
