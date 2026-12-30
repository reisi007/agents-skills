import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  aliasIDFor,
  applyCappedAliases,
  applyLabelRenames,
  formatWindow,
  planCappedAliases,
  planLabelRenames,
  sanitizeName,
  resolveContextCapConfig,
} from "../../.agents/plugins/model-policy/policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CONFIG = resolveContextCapConfig((({providerIDs, contextCap}) => ({providerIDs, contextCap}))(JSON.parse(
  readFileSync(join(ROOT, ".agents", "plugins", "model-policy", "config.json"), "utf8"),
)));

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

test("sanitizeName removes latest, dotted versions, release stamps and compact markers", () => {
  assert.equal(sanitizeName("DeepSeek V4.1 Flash 1214"), "DeepSeek Flash");
  assert.equal(sanitizeName("Latest Hy4 Flash"), "Hy Flash");
  assert.equal(sanitizeName("Hy4 Flash"), "Hy Flash", "compact family marker");
  assert.equal(sanitizeName("Hy4 flash"), "Hy Flash", "canonical family capitalization");
  assert.equal(sanitizeName("SubQ Savant 1.4 Free 1017"), "SubQ Savant Free");
  assert.equal(sanitizeName("Hy Flash V2.6 1214 latest"), "Hy Flash");
  assert.equal(sanitizeName("GPT-5"), "GPT", "separated integer version");
  assert.equal(sanitizeName("V4"), "", "standalone V-prefixed version");
  assert.equal(sanitizeName("Model 1.4.2"), "Model");
  assert.equal(sanitizeName(undefined), "");
  // One-letter identity-style names and protected tier/alias words survive.
  assert.equal(sanitizeName("o3"), "o3");
  assert.equal(sanitizeName("o3-mini"), "o3-mini");
  assert.equal(sanitizeName("B2"), "B2");
  assert.equal(sanitizeName("Free"), "Free");
  assert.equal(sanitizeName("Contributor Free"), "Contributor Free");
});

test("sanitizeName cleans attached dotted versions and canonicalizes Hy Flash", () => {
  assert.equal(sanitizeName("Hy4.1 flash"), "Hy Flash");
  assert.equal(sanitizeName("Hy4.1 flash Free"), "Hy Flash Free");
  assert.equal(sanitizeName("Hy.4.1 flash"), "Hy Flash");
  assert.equal(sanitizeName("Hy4 Flash"), "Hy Flash");
  // Stale already-rewritten labels with a dangling dot/space replay cleanly.
  assert.equal(sanitizeName("Hy. flash (1M)"), "Hy Flash");
  assert.equal(sanitizeName("Hy. flash Free (350k)"), "Hy Flash Free");
  assert.equal(sanitizeName("Hy Flash (1M)"), "Hy Flash");
  assert.equal(sanitizeName(sanitizeName("Hy4.1 flash")), "Hy Flash");
  assert.equal(sanitizeName(sanitizeName("Hy. flash (1M)")), "Hy Flash");
});

test("sanitizeName collapses repeated whitespace and dashes and trims", () => {
  assert.equal(sanitizeName("  DeepSeek   Flash  "), "DeepSeek Flash");
  assert.equal(sanitizeName("A---B"), "A-B");
  assert.equal(sanitizeName("Flash - 1214"), "Flash");
});

test("sanitizeName strips trailing window markers and dash noise idempotently", () => {
  assert.equal(sanitizeName("DeepSeek Flash (1M)"), "DeepSeek Flash");
  assert.equal(sanitizeName("SubQ Savant Free (4M)"), "SubQ Savant Free");
  assert.equal(sanitizeName("DeepSeek Flash (350k)"), "DeepSeek Flash");
  assert.equal(sanitizeName("MiMo-V2.6-Flash Free"), "MiMo-Flash Free");
});

test("sanitizeName always keeps the Contributor training marker", () => {
  // Real tracker names: the marker survives version/stamp cleanup verbatim.
  assert.equal(sanitizeName("Muse Spark 1.2 Contributor"), "Muse Spark Contributor");
  assert.equal(sanitizeName("Muse Spark 1.3 Contributor"), "Muse Spark Contributor");
  assert.equal(sanitizeName("Iceman Contributor Free"), "Iceman Contributor Free");
  assert.equal(sanitizeName("Beam Contributor"), "Beam Contributor");
  assert.equal(sanitizeName("Beam Contributor 1214"), "Beam Contributor");
  assert.equal(sanitizeName("Muse Spark 1.2 Contributor (1M)"), "Muse Spark Contributor");
});

test("sanitizeName restores Contributor from the ID when the catalog name drops it", () => {
  assert.equal(
    sanitizeName("Iceman Free", "iceman-contributor-free"),
    "Iceman Contributor Free",
  );
  assert.equal(sanitizeName("Beam", "beam-contributor"), "Beam Contributor");
  assert.equal(
    sanitizeName("Muse Spark 1.2", "muse-spark-1.2-contributor"),
    "Muse Spark Contributor",
  );
  // No marker in either field: names stay untouched.
  assert.equal(sanitizeName("Iceman Free", "iceman-free"), "Iceman Free");
  // Already present: never duplicated.
  assert.equal(
    sanitizeName("Iceman Contributor Free", "iceman-contributor-free"),
    "Iceman Contributor Free",
  );
  assert.equal(sanitizeName("Contributor"), "Contributor");
  assert.equal(sanitizeName("", "contributor"), "Contributor");
});

test("formatWindow renders a real context window or undefined", () => {
  assert.equal(formatWindow(1048576), "1M");
  assert.equal(formatWindow(4194304), "4M");
  assert.equal(formatWindow(1000000), "1M");
  assert.equal(formatWindow(350000), "350k");
  assert.equal(formatWindow(200000), "200k");
  assert.equal(formatWindow(262144), "262k");
  assert.equal(formatWindow(999), "999");
  assert.equal(formatWindow(0), undefined);
  assert.equal(formatWindow("350000"), undefined);
  assert.equal(formatWindow(undefined), undefined);
});

test("planLabelRenames renames enabled originals of configured providers only", () => {
  const plans = planLabelRenames([
    model("opencode-go", "deepseek-v4.1-flash", {
      name: "DeepSeek V4.1 Flash 1214",
      limit: { context: 1000000 },
    }),
    model("opencode", "mimo-v2.6-flash-free", {
      name: "MiMo-V2.6-Flash Free",
      limit: { context: 200000 },
    }),
    model("opencode", "big-pickle", {
      name: "Big Pickle",
      limit: { context: 200000 },
    }),
    model("opencode-go", "alias", { modelID: "deepseek-v4.1-flash", name: "DeepSeek Flash (350k)" }),
    model("opencode-go", "hy4-flash", { name: "Hy4 flash", limit: { context: 1048576 } }),
    model("opencode-go", "hy-flash-350k", {
      modelID: "hy4-flash",
      name: "Hy Flash (350k)",
      limit: { context: 350000 },
    }),
    model("opencode-go", "gpt-5", {
      name: "GPT-5",
      limit: { context: 500000 },
    }),
    model("opencode-go", "off", { name: "Off 1214", enabled: false }),
    model("openai", "gpt", { name: "GPT 6.1" }),
    model("opencode", "no-context", { limit: { context: "1000000" } }),
    model("opencode", "already", {
      name: "Already Normalized (1M)",
      limit: { context: 1000000 },
    }),
  ], CONFIG);
  assert.deepEqual(plans, [
    { providerID: "opencode-go", id: "deepseek-v4.1-flash", name: "DeepSeek Flash (1M)" },
    { providerID: "opencode", id: "mimo-v2.6-flash-free", name: "MiMo-Flash Free (200k)" },
    { providerID: "opencode", id: "big-pickle", name: "Big Pickle (200k)" },
    { providerID: "opencode-go", id: "hy4-flash", name: "Hy Flash (1M)" },
    { providerID: "opencode-go", id: "gpt-5", name: "GPT (500k)" },
  ]);
  // The 350k alias label keeps its context-variant meaning (never renamed).
  assert.deepEqual(
    planLabelRenames([
      model("opencode-go", "hy-flash-350k", {
        modelID: "hy4-flash",
        name: "Hy Flash (350k)",
        limit: { context: 350000 },
      }),
      model("opencode-go", "concrete-350k", {
        name: "Concrete (350k)",
        limit: { context: 350000 },
      }),
    ], CONFIG),
    [],
  );
  assert.deepEqual(planLabelRenames([], CONFIG), []);
  assert.deepEqual(
    planLabelRenames([model("opencode-go", "a")], { ...CONFIG, providerIDs: [] }),
    [],
  );
  assert.deepEqual(
    planLabelRenames([model("opencode-go", "a")], { ...CONFIG, providerIDs: undefined }),
    [],
  );
});

test("planLabelRenames keeps and restores the Contributor marker in display labels", () => {
  const plans = planLabelRenames([
    model("opencode-go", "beam-contributor", {
      name: "Beam Contributor",
      limit: { context: 1048576 },
    }),
    model("opencode-go", "iceman-contributor-free", {
      name: "Iceman Free",
      limit: { context: 262144 },
    }),
    model("opencode", "muse-spark-1.3-contributor", {
      name: "Muse Spark 1.3",
      limit: { context: 1048576 },
    }),
    model("opencode", "iceman-free", {
      name: "Iceman Free",
      limit: { context: 262144 },
    }),
  ], CONFIG);
  assert.deepEqual(plans, [
    { providerID: "opencode-go", id: "beam-contributor", name: "Beam Contributor (1M)" },
    {
      providerID: "opencode-go",
      id: "iceman-contributor-free",
      name: "Iceman Contributor Free (262k)",
    },
    {
      providerID: "opencode",
      id: "muse-spark-1.3-contributor",
      name: "Muse Spark Contributor (1M)",
    },
    { providerID: "opencode", id: "iceman-free", name: "Iceman Free (262k)" },
  ]);
});

test("planLabelRenames fixes real Hy4.1 labels and stale Hy. flash replay idempotently", () => {
  const catalog = [
    model("opencode-go", "hy4.1-flash", {
      name: "Hy4.1 flash",
      limit: { context: 1048576 },
    }),
    model("opencode-go", "hy4.1-flash-free", {
      name: "Hy4.1 flash Free",
      limit: { context: 350000 },
    }),
    model("opencode-go", "stale-hy", {
      name: "Hy. flash (1M)",
      limit: { context: 1048576 },
    }),
  ];
  const plans = planLabelRenames(catalog, CONFIG);
  assert.deepEqual(plans, [
    { providerID: "opencode-go", id: "hy4.1-flash", name: "Hy Flash (1M)" },
    { providerID: "opencode-go", id: "hy4.1-flash-free", name: "Hy Flash Free (350k)" },
    { providerID: "opencode-go", id: "stale-hy", name: "Hy Flash (1M)" },
  ]);

  const editor = fakeProviderEditor(structuredClone(catalog));
  const first = applyLabelRenames(editor, CONFIG);
  assert.deepEqual(first, plans);
  assert.deepEqual(applyLabelRenames(editor, CONFIG), []);
  assert.equal(editor.updates.length, plans.length);
  assert.equal(editor.getModel("opencode-go", "hy4.1-flash").name, "Hy Flash (1M)");
  assert.equal(editor.getModel("opencode-go", "hy4.1-flash-free").name, "Hy Flash Free (350k)");
  assert.equal(editor.getModel("opencode-go", "stale-hy").name, "Hy Flash (1M)");

  // Capped aliases built from real/stale names are also clean and idempotent.
  const aliasEditor = fakeProviderEditor([
    model("opencode-go", "hy4.1-flash", { name: "Hy4.1 flash" }),
  ]);
  const aliasPlans = applyCappedAliases(aliasEditor, CONFIG);
  assert.deepEqual(aliasPlans.map((p) => p.name), ["Hy Flash (350k)"]);
  assert.deepEqual(applyCappedAliases(aliasEditor, CONFIG), []);
});

test("planCappedAliases keeps the Contributor marker in capped alias labels", () => {
  const plans = planCappedAliases([
    model("opencode-go", "beam-contributor", {
      name: "Beam Contributor 1214",
      limit: { context: 1048576 },
    }),
    model("opencode-go", "muse-spark-1.3-contributor", {
      name: "Muse Spark 1.3",
      limit: { context: 1048576 },
    }),
  ], CONFIG);
  assert.deepEqual(plans.map((p) => p.id), [
    "beam-contributor-350k",
    "muse-spark-1.3-contributor-350k",
  ]);
  assert.deepEqual(plans.map((p) => p.name), [
    "Beam Contributor (350k)",
    "Muse Spark Contributor (350k)",
  ]);
});

test("applyLabelRenames changes only the name and is idempotent", () => {
  const editor = fakeProviderEditor([
    model("opencode", "big-pickle", {
      name: "Big Pickle 1214",
      limit: { context: 200000, input: 500000, output: 32000 },
    }),
  ]);
  const first = applyLabelRenames(editor, CONFIG);
  assert.deepEqual(first, [
    { providerID: "opencode", id: "big-pickle", name: "Big Pickle (200k)" },
  ]);
  assert.deepEqual(editor.updates, ["opencode/big-pickle"]);
  const updated = editor.getModel("opencode", "big-pickle");
  assert.equal(updated.name, "Big Pickle (200k)");
  assert.equal(updated.modelID, "big-pickle");
  assert.deepEqual(updated.limit, { context: 200000, input: 500000, output: 32000 });
  assert.deepEqual(updated.capabilities, { reasoning: true, tools: true });
  assert.deepEqual(updated.cost, [{ input: 1, output: 2 }]);
  assert.deepEqual(applyLabelRenames(editor, CONFIG), []);
  assert.equal(editor.updates.length, 1);
});

test("aliasIDFor appends the suffix once and refuses an already suffixed ID", () => {
  assert.equal(aliasIDFor("hy4-flash", CONFIG.aliasSuffix), "hy4-flash-350k");
  assert.equal(aliasIDFor("hy4-flash-350k", CONFIG.aliasSuffix), undefined);
  assert.equal(
    aliasIDFor("subq-savant-1.4-free", CONFIG.aliasSuffix),
    "subq-savant-1.4-free-350k",
  );
  assert.equal(aliasIDFor(undefined, CONFIG.aliasSuffix), undefined);
  assert.equal(aliasIDFor("hy4-flash", ""), "hy4-flash");
});

test("planCappedAliases filters provider, enabled, real model and context threshold", () => {
  const plans = planCappedAliases([
    model("opencode-go", "a-big"),
    model("openai", "gpt-big"),
    model("anthropic", "other-big"),
    model("opencode-go", "off", { enabled: false }),
    model("opencode-go", "unset", { enabled: undefined }),
    model("opencode-go", "alias", { modelID: "a-big" }),
    model("opencode-go", "exact", { limit: { context: 350000 } }),
    model("opencode-go", "below", { limit: { context: 349999 } }),
    model("opencode-go", "str", { limit: { context: "900000" } }),
    model("opencode-go", "over", { limit: { context: 350001 } }),
  ], CONFIG);
  assert.deepEqual(plans.map((p) => p.id), ["a-big-350k", "unset-350k", "over-350k"]);
  assert.deepEqual(plans.map((p) => p.providerID), ["opencode-go", "opencode-go", "opencode-go"]);
});

test("planCappedAliases creates an alias for an opencode model above the cap", () => {
  const plans = planCappedAliases([
    model("opencode", "muse-ember-1.1-free", {
      name: "Muse Ember 1.1 Free",
      limit: { context: 1048576 },
    }),
  ], CONFIG);
  assert.deepEqual(plans, [
    {
      providerID: "opencode",
      id: "muse-ember-1.1-free-350k",
      modelID: "muse-ember-1.1-free",
      name: "Muse Ember Free (350k)",
      limit: { context: 350000 },
    },
  ]);
});

test("planCappedAliases gives opencode models at or below the cap no alias", () => {
  const plans = planCappedAliases([
    model("opencode", "at-cap", { limit: { context: 350000 } }),
    model("opencode", "below-cap", { limit: { context: 200000 } }),
  ], CONFIG);
  assert.deepEqual(plans, []);
});

test("planCappedAliases dedupes per provider, not globally", () => {
  const goAlias = model("opencode-go", "x-350k", {
    modelID: "X",
    name: "X (350k)",
    limit: { context: 350000 },
  });
  const models = [
    model("opencode-go", "X", { name: "X" }),
    model("opencode", "X", { name: "X" }),
    goAlias,
  ];
  // A capped alias in opencode-go must not suppress opencode's alias.
  assert.deepEqual(
    planCappedAliases(models, CONFIG).map((p) => `${p.providerID}/${p.id}`),
    ["opencode/X-350k"],
  );

  // And the reverse: an opencode alias must not suppress opencode-go's.
  const opencodeAlias = model("opencode", "x-350k", {
    modelID: "X",
    name: "X (350k)",
    limit: { context: 350000 },
  });
  const reverse = [
    model("opencode-go", "X", { name: "X" }),
    model("opencode", "X", { name: "X" }),
    opencodeAlias,
  ];
  assert.deepEqual(
    planCappedAliases(reverse, CONFIG).map((p) => `${p.providerID}/${p.id}`),
    ["opencode-go/X-350k"],
  );
});

test("planCappedAliases skips a generated ID that already exists", () => {
  const models = [
    model("opencode-go", "hy4-flash", { name: "Hy4 Flash" }),
    model("opencode-go", "hy4-flash-350k", {
      modelID: "hy4-flash",
      name: "Hy4 Flash (350k)",
      limit: { context: 350000 },
    }),
  ];
  assert.deepEqual(planCappedAliases(models, CONFIG), []);
  // A differently suffixed capped alias does not occupy the -350k ID.
  const other = [
    model("opencode-go", "hy4-flash", { name: "Hy4 Flash" }),
    model("opencode-go", "hy4-flash-500k", {
      modelID: "hy4-flash",
      name: "Hy4 Flash (500k)",
      limit: { context: 500000 },
    }),
  ];
  assert.deepEqual(planCappedAliases(other, CONFIG).map((p) => p.id), ["hy4-flash-350k"]);
});

test("planCappedAliases skips any capped alias already covering the same model", () => {
  const models = [
    model("opencode-go", "deepseek-v4.1-flash", { name: "DeepSeek V4.1 Flash 1214" }),
    model("opencode-go", "deepseek-flash-350k", {
      modelID: "deepseek-v4.1-flash",
      name: "DeepSeek Flash (350k)",
      limit: { context: 350000 },
    }),
  ];
  assert.deepEqual(planCappedAliases(models, CONFIG), []);
  // A capped alias with a different display name still covers the model and
  // suppresses generation (one capped alias per source): model-policy's
  // enabled family alias `hy-flash-350k` already covers `hy4-flash`, so
  // model-policy must not plan a duplicate direct `hy4-flash-350k` alias.
  const other = [
    model("opencode-go", "hy4-flash", { name: "Hy4 Flash 1214" }),
    model("opencode-go", "hy-flash-350k", {
      modelID: "hy4-flash",
      name: "Hy Flash (350k)",
      limit: { context: 350000 },
    }),
  ];
  assert.deepEqual(planCappedAliases(other, CONFIG), []);
});

test("planCappedAliases covers a source already capped by a static alias of another name", () => {
  const catalog = [
    model("opencode-go", "hy4.1-flash", { name: "Hy4.1 flash" }),
    model("opencode-go", "custom-350k", {
      modelID: "hy4.1-flash",
      name: "Custom (350k)",
      limit: { context: 350000 },
    }),
  ];
  assert.deepEqual(planCappedAliases(catalog, CONFIG), []);

  // Without a static alias covering the source, the direct cap alias is built.
  const uncovered = [model("opencode-go", "hy4.1-flash", { name: "Hy4.1 flash" })];
  const plans = planCappedAliases(uncovered, CONFIG);
  assert.deepEqual(plans.map((p) => p.id), ["hy4.1-flash-350k"]);
  assert.equal(plans[0].name, "Hy Flash (350k)");
  assert.equal(plans[0].limit.context, 350000);

  const editor = fakeProviderEditor(uncovered);
  const first = applyCappedAliases(editor, CONFIG);
  assert.deepEqual(first.map((p) => p.id), ["hy4.1-flash-350k"]);
  assert.equal(editor.getModel("opencode-go", "hy4.1-flash-350k").modelID, "hy4.1-flash");
  assert.deepEqual(applyCappedAliases(editor, CONFIG), []);
  assert.equal(editor.updates.length, 1);
});

test("hidden older models get no stale capped alias; latest keeps its cap alias", () => {
  // A hidden older model (e.g. Hy4 after the family advanced to Hy5) must not
  // produce a new per-model alias, while the enabled latest target does.
  const plans = planCappedAliases([
    model("opencode-go", "hy4-flash", { name: "Hy4 Flash", enabled: false }),
    model("opencode-go", "hy5-flash", { name: "Hy5 Flash" }),
  ], CONFIG);
  assert.deepEqual(plans.map((p) => p.id), ["hy5-flash-350k"]);
  assert.equal(plans[0].modelID, "hy5-flash");
  assert.equal(plans[0].name, "Hy Flash (350k)");

  // When the family alias already caps the latest target, no duplicate direct
  // alias is planned and the hidden old target cannot add one either.
  const catalog = [
    model("opencode-go", "hy4-flash", { name: "Hy4 Flash", enabled: false }),
    model("opencode-go", "hy5-flash", { name: "Hy5 Flash" }),
    model("opencode-go", "hy-flash-350k", {
      modelID: "hy5-flash",
      name: "Hy Flash (350k)",
      limit: { context: 350000 },
    }),
  ];
  assert.deepEqual(planCappedAliases(catalog, CONFIG), []);
  const editor = fakeProviderEditor(catalog);
  assert.deepEqual(applyCappedAliases(editor, CONFIG), []);
  assert.equal(editor.getModel("opencode-go", "hy-flash-350k").enabled, true);
});

test("planCappedAliases includes free models and preserves other limits", () => {
  const plans = planCappedAliases([
    model("opencode-go", "subq-savant-1.4-free", { name: "SubQ Savant 1.4 Free 1017" }),
  ], CONFIG);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].id, "subq-savant-1.4-free-350k");
  assert.equal(plans[0].name, "SubQ Savant Free (350k)");
  assert.deepEqual(plans[0].limit, { context: 350000, input: 500000, output: 32000 });
});

test("applyCappedAliases writes forwarding ID, clean name, capped limit and enabled", () => {
  const editor = fakeProviderEditor([
    model("opencode-go", "subq-savant-1.4-free", { name: "SubQ Savant 1.4 Free 1017" }),
  ]);
  const plans = applyCappedAliases(editor, CONFIG);
  assert.deepEqual(plans.map((p) => p.id), ["subq-savant-1.4-free-350k"]);
  assert.deepEqual(editor.updates, ["opencode-go/subq-savant-1.4-free-350k"]);
  const alias = editor.getModel("opencode-go", "subq-savant-1.4-free-350k");
  assert.equal(alias.modelID, "subq-savant-1.4-free");
  assert.equal(alias.name, "SubQ Savant Free (350k)");
  assert.deepEqual(alias.limit, { context: 350000, input: 500000, output: 32000 });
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

test("disabled or lower-than-configured same-suffix aliases do not suppress a valid cap", () => {
  for (const extra of [{ enabled: false }, { limit: { context: 200000 } }]) {
    const models = [
      model("opencode-go", "hy4-flash"),
      model("opencode-go", "hy-flash-350k", {
        modelID: "hy4-flash", limit: { context: 350000 }, ...extra,
      }),
    ];
    assert.deepEqual(planCappedAliases(models, CONFIG).map((p) => p.id), ["hy4-flash-350k"]);
  }
});

test("non-integer and unsafe native context metadata is not used to invent an alias", () => {
  const models = [350001.5, Infinity, Number.MAX_SAFE_INTEGER + 1].map(
    (context, i) => model("opencode", "invalid-" + i, { limit: { context } })
  );
  assert.deepEqual(planCappedAliases(models, CONFIG), []);
});

test("coverage compares final per-ID effective caps, not pre-policy ceilings", () => {
  const catalog = [
    model("opencode-go", "base"),
    model("opencode-go", "existing-350k", {
      modelID: "base", limit: { context: 350000 },
    }),
  ];
  const policy = { enabled: ["base-350k", "existing-350k"], disabled: [],
    limits: { "existing-350k": { context: 200000 } } };
  const config = { ...CONFIG, policies: { "opencode-go": policy } };
  assert.deepEqual(planCappedAliases(catalog, config).map(p => p.id), ["base-350k"]);
  policy.limits["base-350k"] = { context: 200000 };
  assert.deepEqual(planCappedAliases(catalog, config), [], "same effective permitted cap is coverage");
});
