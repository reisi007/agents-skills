import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  formatModelRef,
  modelKey,
  parseModelRef,
} from "../../.agents/plugins/model-fallback/policy.mjs";
import { workerAliases } from "../../.agents/plugins/model-allowlist/policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PLUGIN_DIR = join(ROOT, ".agents", "plugins", "model-fallback");
const CODE = readFileSync(join(PLUGIN_DIR, "index.ts"), "utf8");
const CONFIG = JSON.parse(
  readFileSync(join(PLUGIN_DIR, "config.json"), "utf8"),
);
const ALLOW_CONFIG = JSON.parse(
  readFileSync(
    join(ROOT, ".agents", "plugins", "model-allowlist", "config.json"),
    "utf8",
  ),
);

const OPENAI = [
  "openai/astra-latest-272",
  "openai/sol-latest-272",
  "openai/terra-latest-272",
  "openai/luna-latest-272",
];
const GO = [
  "opencode-go/deepseek-flash-latest",
  "opencode-go/hy-flash-latest",
  "opencode-go/worker",
  "opencode-go/worker-300k",
];
const FREE_FALLBACK = "opencode/muse-ember-1.1-free-300k";

test("index.ts: both hooks, policy import, catalog list and retry-only switchModel", () => {
  assert.match(CODE, /from "\.\/policy\.mjs"/);
  assert.match(CODE, /ctx\.session\.hook\("experimental\.model\.resolve"/);
  assert.match(CODE, /ctx\.session\.hook\("retry"/);
  assert.match(CODE, /\(await ctx\.model\.list\(\)\)\.data/);
  const retryAt = CODE.indexOf('"retry"');
  const switchAt = CODE.indexOf("switchModel");
  assert.ok(retryAt >= 0, "retry hook registered");
  assert.ok(switchAt > retryAt, "switchModel only in/after the retry hook");
  // The resolve hook must not switch the session.
  const resolveAt = CODE.indexOf('"experimental.model.resolve"');
  const between = CODE.slice(resolveAt, retryAt);
  assert.equal(between.includes("switchModel"), false);
});

test("config.json: every chain key is provider/model and every entry parses", () => {
  assert.equal(typeof CONFIG.chains, "object");
  assert.ok(Array.isArray(CONFIG.quotaErrorTypes));
  for (const [key, entries] of Object.entries(CONFIG.chains)) {
    const parsedKey = parseModelRef(key);
    assert.ok(parsedKey, `chain key ${key}`);
    assert.equal(formatModelRef(parsedKey), key);
    assert.equal(parsedKey.variant, undefined, `chain key ${key} has no variant`);
    assert.equal(modelKey(key), key, `chain key ${key} is a model key`);
    assert.ok(Array.isArray(entries), `chain ${key} is an array`);
    for (const entry of entries) {
      const parsedEntry = parseModelRef(entry);
      assert.ok(parsedEntry, `chain ${key} entry ${entry}`);
      assert.ok(modelKey(parsedEntry), `entry key ${entry}`);
    }
  }
});

test("config.json: allowlist-owned chain entries exist in the allowlist config", () => {
  const owned = new Set();
  for (const [family, rule] of Object.entries(
    ALLOW_CONFIG.familyAliases?.families ?? {},
  )) {
    const providerID = family.split("/")[0];
    owned.add(`${providerID}/${rule.alias}`);
  }
  for (const [providerID, policy] of Object.entries(ALLOW_CONFIG.policies ?? {})) {
    for (const id of policy.enabled ?? []) owned.add(`${providerID}/${id}`);
  }
  const offPeak = { days: [], windows: [] };
  for (const { providerID, aliasID } of workerAliases(ALLOW_CONFIG, new Date(), offPeak)) {
    owned.add(`${providerID}/${aliasID}`);
  }
  for (const entries of Object.values(CONFIG.chains)) {
    for (const entry of entries) {
      const ref = parseModelRef(entry);
      assert.ok(ref, `chain entry ${entry}`);
      if (ref.providerID !== "openai" && ref.providerID !== "opencode-go") continue;
      assert.ok(
        owned.has(modelKey(ref)),
        `${entry} is not an alias owned by model-allowlist`,
      );
    }
  }
});

test("config.json: shipped quota types and chains", () => {
  for (const type of [
    "provider.quota",
    "provider.free-limit",
    "provider.go-limit",
    "provider.budget-limit",
    "provider.model-budget-limit",
  ]) {
    assert.ok(CONFIG.quotaErrorTypes.includes(type), type);
  }
  for (const key of [...OPENAI, ...GO]) {
    assert.ok(
      Object.hasOwn(CONFIG.chains, key),
      `missing chain for ${key}`,
    );
    assert.ok(CONFIG.chains[key].length > 0, `empty chain for ${key}`);
  }
  for (const key of OPENAI) {
    assert.equal(
      CONFIG.chains[key].at(-1),
      FREE_FALLBACK,
      `${key} must end on the free fallback`,
    );
  }
});
