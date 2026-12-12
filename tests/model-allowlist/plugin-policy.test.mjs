import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  applyPolicy,
  capFor,
  isSelectable,
} from "../../.agents/plugins/model-allowlist/policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PLUGIN_DIR = join(ROOT, ".agents", "plugins", "model-allowlist");
const CODE = readFileSync(join(PLUGIN_DIR, "index.ts"), "utf8");
const CONFIG = JSON.parse(
  readFileSync(join(PLUGIN_DIR, "config.json"), "utf8"),
);

// Editor double: the transform only sees list/update, so recording their
// calls gives a real behavioural trace. remove() would be recorded too.
function fakeEditor(models) {
  const listArgs = [];
  const updates = [];
  const drafts = new Map();
  const removals = [];
  return {
    listArgs,
    updates,
    drafts,
    removals,
    list(...args) {
      listArgs.push(args);
      return models;
    },
    update(providerID, modelID, mutate) {
      const key = `${providerID}/${modelID}`;
      const model = models.find(
        (m) => m.providerID === providerID && m.id === modelID,
      );
      const draft = model ? structuredClone(model) : { providerID, id: modelID };
      mutate(draft);
      updates.push(key);
      drafts.set(key, draft);
    },
    remove(...args) {
      removals.push(args);
    },
  };
}

const updatesFor = (editor, providerID) =>
  editor.updates.filter((key) => key.startsWith(`${providerID}/`));

const MODELS = [
  { providerID: "openai", id: "luna-latest-272", limit: { context: 272000, input: 500000 } },
  { providerID: "openai", id: "terra-latest-272", limit: { context: 272000, input: 500000 } },
  { providerID: "openai", id: "sol-latest-272", limit: { context: 272000, input: 500000 } },
  { providerID: "openai", id: "astra-latest-272", limit: { context: 272000, input: 500000 } },
  { providerID: "openai", id: "gpt-6-luna", limit: { context: 1000000, input: 500000 } },
  { providerID: "openai", id: "gpt-6.1-terra", limit: { context: 1000000, input: 500000 } },
  { providerID: "openai", id: "gpt-6.2-sol", limit: { context: 1000000, input: 500000 } },
  { providerID: "openai", id: "gpt-6.3-astra", limit: { context: 1000000, input: 500000 } },
  { providerID: "openai", id: "future-openai", limit: { context: 1000000 } },
  { providerID: "opencode-go", id: "hy4-flash", limit: { context: 1048576 } },
  { providerID: "opencode-go", id: "hy4-flash-300k", limit: { context: 300000 } },
  { providerID: "opencode-go", id: "deepseek-v4.1-flash", limit: { context: 1000000, input: 384000 } },
  { providerID: "opencode-go", id: "deepseek-v4.1-flash-300k", limit: { context: 300000, input: 384000 } },
  { providerID: "opencode-go", id: "some-future", limit: { context: 1000000 } },
  { providerID: "synthetic", id: "allowed", limit: { context: 500000 } },
  { providerID: "synthetic", id: "spam", limit: { context: 500000 } },
];

test("config.json: one openai policy with four aliases and 272000 caps", () => {
  assert.deepEqual(Object.keys(CONFIG), ["policies", "worker", "familyAliases"]);
  assert.deepEqual(Object.keys(CONFIG.policies), ["openai"]);
  const policy = CONFIG.policies.openai;
  assert.deepEqual(policy.enabled, [
    "luna-latest-272",
    "terra-latest-272",
    "sol-latest-272",
    "astra-latest-272",
  ]);
  assert.deepEqual(policy.disabled, []);
  assert.deepEqual(policy.limits, {
    "luna-latest-272": { context: 272000, input: 272000 },
    "terra-latest-272": { context: 272000, input: 272000 },
    "sol-latest-272": { context: 272000, input: 272000 },
    "astra-latest-272": { context: 272000, input: 272000 },
  });
  // The worker targets live under the separate top-level `worker` key, not in
  // any policy: applyPolicy still leaves every opencode-go model untouched.
  assert.ok(!JSON.stringify(CONFIG.policies).includes("opencode-go"));
});

test("isSelectable: whitelist, blacklist and disabled-wins on plain model IDs", () => {
  const enabled = new Set([
    "luna-latest-272",
    "terra-latest-272",
    "sol-latest-272",
    "astra-latest-272",
  ]);
  const none = new Set();
  assert.equal(isSelectable("luna-latest-272", enabled, none), true);
  assert.equal(isSelectable("sol-latest-272", enabled, none), true);
  assert.equal(isSelectable("astra-latest-272", enabled, none), true);
  assert.equal(isSelectable("gpt-6.2-sol", enabled, none), false);
  assert.equal(isSelectable("gpt-6.3-astra", enabled, none), false);
  assert.equal(isSelectable("gpt-6-luna", enabled, none), false);
  assert.equal(isSelectable("future-model", enabled, none), false);
  assert.equal(isSelectable("future-model", none, none), true);
  assert.equal(isSelectable("spam", none, new Set(["spam"])), false);
  assert.equal(
    isSelectable("luna-latest-272", enabled, new Set(["luna-latest-272"])),
    false,
  );
});

test("capFor: only configured caps of the given provider, no prototype fallbacks", () => {
  const limits = CONFIG.policies.openai.limits;
  assert.deepEqual(capFor("terra-latest-272", limits), {
    context: 272000,
    input: 272000,
  });
  assert.deepEqual(capFor("sol-latest-272", limits), {
    context: 272000,
    input: 272000,
  });
  assert.deepEqual(capFor("astra-latest-272", limits), {
    context: 272000,
    input: 272000,
  });
  assert.equal(capFor("gpt-6.2-sol", limits), undefined);
  assert.equal(capFor("gpt-6.3-astra", limits), undefined);
  assert.equal(capFor("gpt-6-luna", limits), undefined);
  assert.equal(capFor("hy4-flash", limits), undefined);
  assert.equal(capFor("constructor", limits), undefined);
});

test("applyPolicy reads policies from config, lists all models and never removes", () => {
  const editor = fakeEditor(MODELS);
  applyPolicy(editor, CONFIG);
  assert.deepEqual(editor.listArgs, [[]], "editor.list() takes no provider argument");
  assert.deepEqual(editor.removals, []);
  const none = fakeEditor(MODELS);
  applyPolicy(none, { policies: {} });
  assert.deepEqual(none.updates, [], "no policies means no updates anywhere");
});

test("openai whitelist hides catalog/future models and caps only the four aliases", () => {
  const editor = fakeEditor(MODELS);
  applyPolicy(editor, CONFIG);
  for (const key of [
    "openai/gpt-6-luna",
    "openai/gpt-6.1-terra",
    "openai/gpt-6.2-sol",
    "openai/gpt-6.3-astra",
    "openai/future-openai",
  ]) {
    assert.equal(editor.drafts.get(key)?.enabled, false, key);
  }
  for (const key of [
    "openai/luna-latest-272",
    "openai/terra-latest-272",
    "openai/sol-latest-272",
    "openai/astra-latest-272",
  ]) {
    assert.notEqual(editor.drafts.get(key)?.enabled, false, `${key} stays enabled`);
    assert.deepEqual(editor.drafts.get(key).limit, {
      context: 272000,
      input: 272000,
    });
  }
  assert.deepEqual(updatesFor(editor, "openai").sort(), [
    "openai/astra-latest-272",
    "openai/future-openai",
    "openai/gpt-6-luna",
    "openai/gpt-6.1-terra",
    "openai/gpt-6.2-sol",
    "openai/gpt-6.3-astra",
    "openai/luna-latest-272",
    "openai/sol-latest-272",
    "openai/terra-latest-272",
  ].sort());
});

test("caps lower existing numeric limits only, never raise or touch other models", () => {
  const models = [
    { providerID: "openai", id: "luna-latest-272", limit: { context: 100000, input: 200000 } },
    { providerID: "openai", id: "terra-latest-272", limit: { context: 272000, input: 500000 } },
    { providerID: "openai", id: "sol-latest-272", limit: { context: 272000, input: 500000 } },
    { providerID: "openai", id: "astra-latest-272", limit: { context: 500000, input: 500000 } },
    { providerID: "openai", id: "gpt-6-luna", limit: { context: 1000000, input: 500000 } },
  ];
  const editor = fakeEditor(models);
  applyPolicy(editor, CONFIG);
  assert.deepEqual(editor.drafts.get("openai/luna-latest-272").limit, {
    context: 100000,
    input: 200000,
  });
  assert.deepEqual(editor.drafts.get("openai/terra-latest-272").limit, {
    context: 272000,
    input: 272000,
  });
  assert.deepEqual(editor.drafts.get("openai/sol-latest-272").limit, {
    context: 272000,
    input: 272000,
  });
  assert.deepEqual(editor.drafts.get("openai/astra-latest-272").limit, {
    context: 272000,
    input: 272000,
  });
  assert.deepEqual(editor.drafts.get("openai/gpt-6-luna").limit, {
    context: 1000000,
    input: 500000,
  });
});

test("opencode-go has no policy, so no model is ever updated or capped", () => {
  const editor = fakeEditor(MODELS);
  applyPolicy(editor, CONFIG);
  assert.deepEqual(updatesFor(editor, "opencode-go"), []);
  assert.deepEqual(updatesFor(editor, "synthetic"), []);
  for (const model of MODELS.filter((m) => m.providerID !== "openai")) {
    assert.equal(
      editor.drafts.get(`${model.providerID}/${model.id}`),
      undefined,
      `${model.providerID}/${model.id} is left as the catalog provides it`,
    );
  }
});

test("policies are independent: one provider whitelist, another blacklist", () => {
  const config = {
    policies: {
      openai: CONFIG.policies.openai,
      synthetic: {
        enabled: [],
        disabled: ["spam"],
        limits: { allowed: { context: 200000 } },
      },
    },
  };
  const editor = fakeEditor(MODELS);
  applyPolicy(editor, config);
  assert.equal(editor.drafts.get("synthetic/spam").enabled, false);
  assert.notEqual(editor.drafts.get("synthetic/allowed").enabled, false);
  assert.equal(editor.drafts.get("synthetic/allowed").limit.context, 200000);
  assert.equal(editor.drafts.get("openai/gpt-6-luna").enabled, false);
  assert.deepEqual(updatesFor(editor, "opencode-go"), []);
  assert.deepEqual(updatesFor(editor, "synthetic").sort(), [
    "synthetic/allowed",
    "synthetic/spam",
  ]);
});

test("disabled wins within a provider in both modes", () => {
  const whitelist = fakeEditor(MODELS);
  applyPolicy(whitelist, {
    policies: {
      openai: { enabled: ["gpt-6-luna"], disabled: ["gpt-6-luna"], limits: {} },
    },
  });
  assert.equal(whitelist.drafts.get("openai/gpt-6-luna").enabled, false);
  const blacklist = fakeEditor(MODELS);
  applyPolicy(blacklist, {
    policies: {
      openai: { enabled: [], disabled: ["future-openai"], limits: {} },
    },
  });
  assert.equal(blacklist.drafts.get("openai/future-openai").enabled, false);
  assert.equal(
    blacklist.drafts.get("openai/gpt-6-luna"),
    undefined,
    "other models stay as catalog provides them",
  );
});

test("whitelisted aliases are re-enabled after a transform replay hides their template", () => {
  const models = [
    { providerID: "openai", id: "luna-latest-272", enabled: false, limit: { context: 500000, input: 500000 } },
    { providerID: "openai", id: "terra-latest-272", enabled: false, limit: { context: 500000 } },
    { providerID: "openai", id: "sol-latest-272", enabled: false, limit: { context: 500000 } },
    { providerID: "openai", id: "astra-latest-272", enabled: false, limit: { context: 500000 } },
    { providerID: "openai", id: "gpt-6-luna", enabled: true, limit: { context: 1000000 } },
  ];
  const editor = fakeEditor(models);
  applyPolicy(editor, CONFIG);
  assert.equal(editor.drafts.get("openai/luna-latest-272").enabled, true);
  assert.equal(editor.drafts.get("openai/terra-latest-272").enabled, true);
  assert.equal(editor.drafts.get("openai/sol-latest-272").enabled, true);
  assert.equal(editor.drafts.get("openai/astra-latest-272").enabled, true);
  assert.equal(editor.drafts.get("openai/gpt-6-luna").enabled, false);
  assert.deepEqual(editor.drafts.get("openai/luna-latest-272").limit, {
    context: 272000,
    input: 272000,
  });
});

test("plugin keeps its id, loads config.json at runtime and wires applyPolicy", () => {
  assert.ok(CODE.includes('id: "model-allowlist"'));
  assert.ok(
    CODE.includes('readFileSync(new URL("./config.json", import.meta.url), "utf8")'),
  );
  assert.ok(CODE.includes("applyPolicy(editor, config)"));
});
