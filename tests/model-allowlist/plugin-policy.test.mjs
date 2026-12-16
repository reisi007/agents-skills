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
  { providerID: "openai", id: "luna-272k", limit: { context: 272000, input: 500000 } },
  { providerID: "openai", id: "terra-272k", limit: { context: 272000, input: 500000 } },
  { providerID: "openai", id: "sol-272k", limit: { context: 272000, input: 500000 } },
  { providerID: "openai", id: "astra-272k", limit: { context: 272000, input: 500000 } },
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
    "luna-272k",
    "terra-272k",
    "sol-272k",
    "astra-272k",
  ]);
  assert.deepEqual(policy.disabled, []);
  assert.deepEqual(policy.limits, {
    "luna-272k": { context: 272000, input: 272000 },
    "terra-272k": { context: 272000, input: 272000 },
    "sol-272k": { context: 272000, input: 272000 },
    "astra-272k": { context: 272000, input: 272000 },
  });
  // The worker targets live under the separate top-level `worker` key, not in
  // any policy: applyPolicy still leaves every opencode-go model untouched.
  assert.ok(!JSON.stringify(CONFIG.policies).includes("opencode-go"));
});

test("isSelectable: whitelist, blacklist and disabled-wins on plain model IDs", () => {
  const enabled = new Set([
    "luna-272k",
    "terra-272k",
    "sol-272k",
    "astra-272k",
  ]);
  const none = new Set();
  assert.equal(isSelectable("luna-272k", enabled, none), true);
  assert.equal(isSelectable("sol-272k", enabled, none), true);
  assert.equal(isSelectable("astra-272k", enabled, none), true);
  assert.equal(isSelectable("gpt-6.2-sol", enabled, none), false);
  assert.equal(isSelectable("gpt-6.3-astra", enabled, none), false);
  assert.equal(isSelectable("gpt-6-luna", enabled, none), false);
  assert.equal(isSelectable("future-model", enabled, none), false);
  assert.equal(isSelectable("future-model", none, none), true);
  assert.equal(isSelectable("spam", none, new Set(["spam"])), false);
  assert.equal(
    isSelectable("luna-272k", enabled, new Set(["luna-272k"])),
    false,
  );
});

test("capFor: only configured caps of the given provider, no prototype fallbacks", () => {
  const limits = CONFIG.policies.openai.limits;
  assert.deepEqual(capFor("terra-272k", limits), {
    context: 272000,
    input: 272000,
  });
  assert.deepEqual(capFor("sol-272k", limits), {
    context: 272000,
    input: 272000,
  });
  assert.deepEqual(capFor("astra-272k", limits), {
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
    "openai/luna-272k",
    "openai/terra-272k",
    "openai/sol-272k",
    "openai/astra-272k",
  ]) {
    assert.notEqual(editor.drafts.get(key)?.enabled, false, `${key} stays enabled`);
    assert.deepEqual(editor.drafts.get(key).limit, {
      context: 272000,
      input: 272000,
    });
  }
  assert.deepEqual(updatesFor(editor, "openai").sort(), [
    "openai/astra-272k",
    "openai/future-openai",
    "openai/gpt-6-luna",
    "openai/gpt-6.1-terra",
    "openai/gpt-6.2-sol",
    "openai/gpt-6.3-astra",
    "openai/luna-272k",
    "openai/sol-272k",
    "openai/terra-272k",
  ].sort());
});

test("no 1M OpenAI variant: 1M catalog models stay disabled and four aliases cap 1M/500k to 272000", () => {
  const alias = (id) => ({
    providerID: "openai",
    id,
    enabled: true,
    limit: { context: 1000000, input: 500000, output: 128000 },
  });
  const models = [
    ...["luna-272k", "terra-272k", "sol-272k", "astra-272k"].map(alias),
    { providerID: "openai", id: "gpt-6-luna", limit: { context: 1000000, input: 922000 } },
    { providerID: "openai", id: "gpt-9-sol-1m", limit: { context: 1000000, input: 1000000 } },
    { providerID: "openai", id: "future-openai-1m", limit: { context: 1000000 } },
  ];
  const editor = fakeEditor(models);
  applyPolicy(editor, CONFIG);

  // The whitelist admits only the four aliases: no 1M alias or catalog row
  // stays enabled, even one already shaped like a capped alias.
  const enabled = models.filter(
    (m) => editor.drafts.get(`openai/${m.id}`)?.enabled !== false,
  );
  assert.deepEqual(enabled.map((m) => m.id), [
    "luna-272k", "terra-272k", "sol-272k", "astra-272k",
  ]);
  for (const id of ["gpt-6-luna", "gpt-9-sol-1m", "future-openai-1m"]) {
    assert.equal(editor.drafts.get(`openai/${id}`).enabled, false, `${id} disabled`);
  }
  // A catalog-advertised 1M/500k window on an alias is lowered to 272000/272000.
  for (const id of CONFIG.policies.openai.enabled) {
    assert.deepEqual(editor.drafts.get(`openai/${id}`).limit, {
      context: 272000, input: 272000, output: 128000,
    });
  }
  // Disabled 1M catalog models keep their own limits: no 1M variant is created.
  assert.deepEqual(editor.drafts.get("openai/gpt-6-luna").limit, {
    context: 1000000, input: 922000,
  });
  assert.deepEqual(editor.drafts.get("openai/gpt-9-sol-1m").limit, {
    context: 1000000, input: 1000000,
  });
  assert.equal(Object.keys(CONFIG.policies.openai.limits).length, 4);
  assert.ok(Object.values(CONFIG.policies.openai.limits).every(
    (cap) => cap.context === 272000 && cap.input === 272000,
  ));
});

test("caps lower existing numeric limits only, never raise or touch other models", () => {
  const models = [
    { providerID: "openai", id: "luna-272k", limit: { context: 100000, input: 200000 } },
    { providerID: "openai", id: "terra-272k", limit: { context: 272000, input: 500000 } },
    { providerID: "openai", id: "sol-272k", limit: { context: 272000, input: 500000 } },
    { providerID: "openai", id: "astra-272k", limit: { context: 500000, input: 500000 } },
    { providerID: "openai", id: "gpt-6-luna", limit: { context: 1000000, input: 500000 } },
  ];
  const editor = fakeEditor(models);
  applyPolicy(editor, CONFIG);
  assert.deepEqual(editor.drafts.get("openai/luna-272k").limit, {
    context: 100000,
    input: 200000,
  });
  assert.deepEqual(editor.drafts.get("openai/terra-272k").limit, {
    context: 272000,
    input: 272000,
  });
  assert.deepEqual(editor.drafts.get("openai/sol-272k").limit, {
    context: 272000,
    input: 272000,
  });
  assert.deepEqual(editor.drafts.get("openai/astra-272k").limit, {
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
    { providerID: "openai", id: "luna-272k", enabled: false, limit: { context: 500000, input: 500000 } },
    { providerID: "openai", id: "terra-272k", enabled: false, limit: { context: 500000 } },
    { providerID: "openai", id: "sol-272k", enabled: false, limit: { context: 500000 } },
    { providerID: "openai", id: "astra-272k", enabled: false, limit: { context: 500000 } },
    { providerID: "openai", id: "gpt-6-luna", enabled: true, limit: { context: 1000000 } },
  ];
  const editor = fakeEditor(models);
  applyPolicy(editor, CONFIG);
  assert.equal(editor.drafts.get("openai/luna-272k").enabled, true);
  assert.equal(editor.drafts.get("openai/terra-272k").enabled, true);
  assert.equal(editor.drafts.get("openai/sol-272k").enabled, true);
  assert.equal(editor.drafts.get("openai/astra-272k").enabled, true);
  assert.equal(editor.drafts.get("openai/gpt-6-luna").enabled, false);
  assert.deepEqual(editor.drafts.get("openai/luna-272k").limit, {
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
