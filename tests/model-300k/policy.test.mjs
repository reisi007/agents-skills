import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  aliasIDFor,
  applyCappedAliases,
  planCappedAliases,
  sanitizeName,
} from "../../.agents/plugins/model-300k/policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CONFIG = JSON.parse(
  readFileSync(join(ROOT, ".agents", "plugins", "model-300k", "config.json"), "utf8"),
);

const model = (providerID, id, extra = {}) => ({
  id,
  modelID: id,
  providerID,
  name: id,
  enabled: true,
  limit: { context: 1000000, input: 500000, output: 32000 },
  cost: [{ input: 1, output: 2 }],
  capabilities: { reasoning: true, tools: true },
  variants: [{ id: "high" }],
  ...extra,
});

// Editor double mirroring core's provider editor: models.update copies the
// registered catalog definition, runs the draft callback and resets identity.
function fakeProviderEditor(catalog) {
  const records = new Map();
  const updates = [];
  for (const m of catalog) {
    if (!records.has(m.providerID))
      records.set(m.providerID, { provider: { id: m.providerID }, models: new Map() });
    records.get(m.providerID).models.set(m.id, m);
  }
  return {
    updates,
    add(m) {
      if (!records.has(m.providerID))
        records.set(m.providerID, { provider: { id: m.providerID }, models: new Map() });
      records.get(m.providerID).models.set(m.id, m);
    },
    list: () => [...records.values()],
    get: (providerID) => records.get(providerID),
    getModel: (providerID, id) => records.get(providerID)?.models.get(id),
    models: {
      update(providerID, id, mutate) {
        const base = records.get(providerID)?.models.get(id) ?? { providerID, id };
        const draft = structuredClone(base);
        mutate(draft);
        draft.id = id;
        draft.providerID = providerID;
        if (!records.has(providerID))
          records.set(providerID, { provider: { id: providerID }, models: new Map() });
        records.get(providerID).models.set(id, draft);
        updates.push(`${providerID}/${id}`);
      },
    },
  };
}

test("sanitizeName removes latest, dotted versions and release stamps; Hy4 survives", () => {
  assert.equal(sanitizeName("DeepSeek V4.1 Flash 1214"), "DeepSeek Flash");
  assert.equal(sanitizeName("Latest Hy4 Flash"), "Hy4 Flash");
  assert.equal(sanitizeName("SubQ Savant 1.4 Free 1017"), "SubQ Savant Free");
  assert.equal(sanitizeName("Hy4 Flash"), "Hy4 Flash", "no dot means no version token");
  assert.equal(sanitizeName("Hy Flash V2.6 1214 latest"), "Hy Flash");
  assert.equal(sanitizeName("Model 1.4.2"), "Model");
  assert.equal(sanitizeName(undefined), "");
});

test("sanitizeName collapses repeated whitespace and dashes and trims", () => {
  assert.equal(sanitizeName("  DeepSeek   Flash  "), "DeepSeek Flash");
  assert.equal(sanitizeName("A---B"), "A-B");
  assert.equal(sanitizeName("Flash - 1214"), "Flash");
});

test("aliasIDFor appends the suffix once and refuses an already suffixed ID", () => {
  assert.equal(aliasIDFor("hy4-flash", CONFIG.aliasSuffix), "hy4-flash-300k");
  assert.equal(aliasIDFor("hy4-flash-300k", CONFIG.aliasSuffix), undefined);
  assert.equal(
    aliasIDFor("subq-savant-1.4-free", CONFIG.aliasSuffix),
    "subq-savant-1.4-free-300k",
  );
  assert.equal(aliasIDFor(undefined, CONFIG.aliasSuffix), undefined);
  assert.equal(aliasIDFor("hy4-flash", ""), "hy4-flash");
});

test("planCappedAliases filters provider, enabled, real model and context threshold", () => {
  const plans = planCappedAliases([
    model("opencode-go", "a-big"),
    model("openai", "gpt-big"),
    model("opencode", "other-big"),
    model("opencode-go", "off", { enabled: false }),
    model("opencode-go", "unset", { enabled: undefined }),
    model("opencode-go", "alias", { modelID: "a-big" }),
    model("opencode-go", "exact", { limit: { context: 300000 } }),
    model("opencode-go", "below", { limit: { context: 299999 } }),
    model("opencode-go", "str", { limit: { context: "900000" } }),
    model("opencode-go", "over", { limit: { context: 300001 } }),
  ], CONFIG);
  assert.deepEqual(plans.map((p) => p.id), ["a-big-300k", "unset-300k", "over-300k"]);
  assert.deepEqual(plans.map((p) => p.providerID), ["opencode-go", "opencode-go", "opencode-go"]);
});

test("planCappedAliases skips a generated ID that already exists", () => {
  const models = [
    model("opencode-go", "hy4-flash", { name: "Hy4 Flash" }),
    model("opencode-go", "hy4-flash-300k", {
      modelID: "hy4-flash",
      name: "Hy4 Flash (300k)",
      limit: { context: 300000 },
    }),
  ];
  assert.deepEqual(planCappedAliases(models, CONFIG), []);
  // A differently suffixed capped alias does not occupy the -300k ID.
  const other = [
    model("opencode-go", "hy4-flash", { name: "Hy4 Flash" }),
    model("opencode-go", "hy4-flash-500k", {
      modelID: "hy4-flash",
      name: "Hy4 Flash (500k)",
      limit: { context: 500000 },
    }),
  ];
  assert.deepEqual(planCappedAliases(other, CONFIG).map((p) => p.id), ["hy4-flash-300k"]);
});

test("planCappedAliases skips any capped alias already covering the same model", () => {
  const models = [
    model("opencode-go", "deepseek-v4.1-flash", { name: "DeepSeek V4.1 Flash 1214" }),
    model("opencode-go", "deepseek-flash-300k", {
      modelID: "deepseek-v4.1-flash",
      name: "DeepSeek Flash (300k)",
      limit: { context: 300000 },
    }),
  ];
  assert.deepEqual(planCappedAliases(models, CONFIG), []);
  // A capped alias with a different display name still covers the model and
  // suppresses generation (one capped alias per source).
  const other = [
    model("opencode-go", "hy4-flash", { name: "Hy4 Flash 1214" }),
    model("opencode-go", "hy-flash-300k", {
      modelID: "hy4-flash",
      name: "Hy Flash (300k)",
      limit: { context: 300000 },
    }),
  ];
  assert.deepEqual(planCappedAliases(other, CONFIG), []);
});

test("planCappedAliases includes free models and preserves other limits", () => {
  const plans = planCappedAliases([
    model("opencode-go", "subq-savant-1.4-free", { name: "SubQ Savant 1.4 Free 1017" }),
  ], CONFIG);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].id, "subq-savant-1.4-free-300k");
  assert.equal(plans[0].name, "SubQ Savant Free (300k)");
  assert.deepEqual(plans[0].limit, { context: 300000, input: 500000, output: 32000 });
});

test("applyCappedAliases writes forwarding ID, clean name, capped limit and enabled", () => {
  const editor = fakeProviderEditor([
    model("opencode-go", "subq-savant-1.4-free", { name: "SubQ Savant 1.4 Free 1017" }),
  ]);
  const plans = applyCappedAliases(editor, CONFIG);
  assert.deepEqual(plans.map((p) => p.id), ["subq-savant-1.4-free-300k"]);
  assert.deepEqual(editor.updates, ["opencode-go/subq-savant-1.4-free-300k"]);
  const alias = editor.getModel("opencode-go", "subq-savant-1.4-free-300k");
  assert.equal(alias.modelID, "subq-savant-1.4-free");
  assert.equal(alias.name, "SubQ Savant Free (300k)");
  assert.deepEqual(alias.limit, { context: 300000, input: 500000, output: 32000 });
  assert.equal(alias.enabled, true);
  assert.deepEqual(alias.capabilities, { reasoning: true, tools: true });
  assert.deepEqual(alias.cost, [{ input: 1, output: 2 }]);
});

test("applyCappedAliases is idempotent on replay", () => {
  const editor = fakeProviderEditor([
    model("opencode-go", "a-big", { name: "A Big 1214" }),
  ]);
  const first = applyCappedAliases(editor, CONFIG);
  assert.equal(first.length, 1);
  assert.equal(editor.updates.length, 1);
  assert.deepEqual(applyCappedAliases(editor, CONFIG), []);
  assert.equal(editor.updates.length, 1);
});
