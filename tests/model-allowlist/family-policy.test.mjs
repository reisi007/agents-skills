import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  applyWorkerAliases,
  compareVersions,
  versionTuple,
} from "../../.agents/plugins/model-allowlist/policy.mjs";

// index.ts owns the alias manager (the ratchet caps plugin files at 400
// lines). Stub its only OpenCode import before importing it dynamically.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@opencode/plugin")
      return { url: "stub:opencode-plugin-family", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "stub:opencode-plugin-family")
      return {
        format: "module",
        source: "export const Plugin = { define: (def) => def }",
        shortCircuit: true,
      };
    return nextLoad(url, context);
  },
});

const INDEX = "../../.agents/plugins/model-allowlist/index.ts";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CONFIG = JSON.parse(
  readFileSync(join(ROOT, ".agents", "plugins", "model-allowlist", "config.json"), "utf8"),
);
const SHIPPED = CONFIG.familyAliases.families;
// The shipped hy rule is enabled (plugin-owned `hy-flash-300k`, the fixed
// Hy 300k default); a synthetic disabled copy exercises the inert path below.
const FAMILIES = structuredClone(SHIPPED);
// Functional tests use a config with the hy rule enabled.
const TEST_CONFIG = structuredClone(CONFIG);
const pluginModule = async () => await import(INDEX);

const model = (providerID, id, family, extra = {}) => ({
  id,
  modelID: id,
  providerID,
  family,
  name: id,
  status: "active",
  type: "chat",
  enabled: true,
  limit: { context: 1000000, input: 500000, output: 32000 },
  cost: [{ input: 1, output: 2, cache: { read: 0, write: 0 } }],
  capabilities: { reasoning: true, tools: true },
  variants: [{ id: "high", settings: { reasoningEffort: "high" } }],
  settings: { temperature: 0.2 },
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

const silent = () => {};

test("config.json owns seven provider/family rules; arrays are the shipped ones", () => {
  assert.deepEqual(Object.keys(CONFIG), ["policies", "worker", "familyAliases"]);
  assert.equal(CONFIG.familyAliases.quotaUrl, CONFIG.worker.rulesUrl);
  assert.deepEqual(Object.keys(FAMILIES), [
    "openai/gpt-luna",
    "openai/gpt-terra",
    "openai/gpt-sol",
    "openai/gpt-astra",
    "opencode-go/deepseek-flash",
    "opencode-go/hy-flash",
    "opencode-go/muse-ember",
  ]);
  assert.deepEqual(
    Object.values(FAMILIES).map((r) => r.alias),
    [
      "luna-272k",
      "terra-272k",
      "sol-272k",
      "astra-272k",
      "deepseek-flash-300k",
      "hy-flash-300k",
      "muse-ember-300k",
    ],
  );
  assert.deepEqual(FAMILIES["openai/gpt-luna"].limit, { context: 272000, input: 272000 });
  assert.deepEqual(FAMILIES["openai/gpt-terra"].limit, { context: 272000, input: 272000 });
  assert.deepEqual(FAMILIES["openai/gpt-sol"].limit, { context: 272000, input: 272000 });
  assert.deepEqual(FAMILIES["openai/gpt-astra"].limit, { context: 272000, input: 272000 });
  assert.equal(FAMILIES["openai/gpt-luna"].settings, undefined, "no settings overlay on any OpenAI rule");
  assert.equal(FAMILIES["openai/gpt-sol"].settings?.reasoningEffort, undefined);
  assert.equal(FAMILIES["openai/gpt-astra"].settings?.reasoningEffort, undefined);
  assert.equal(FAMILIES["opencode-go/hy-flash"].limit.context, 300000, "capped by the device config");
  assert.equal(FAMILIES["opencode-go/deepseek-flash"].limit.context, 300000, "capped by the device config");
  assert.equal(SHIPPED["opencode-go/hy-flash"].disabled, undefined, "hy-flash-300k is plugin-owned and enabled");
  // Same-family IDs are not hardcoded: each rule is a config pattern.
  for (const rule of Object.values(FAMILIES))
    assert.match(rule.versionPattern, /\(\?<version>/);
});

test("shipped config enables hy-flash-300k as the plugin-owned Hy 300k default", async () => {
  const { applyFamilyAliases, familyCandidates, selectFamilyTargets } = await pluginModule();
  const editor = fakeProviderEditor([
    model("opencode-go", "hy4-flash", "hy-flash"),
  ]);
  const targets = selectFamilyTargets(familyCandidates(editor, SHIPPED), CONFIG, new Set());
  assert.equal(targets["hy-flash-300k"], "opencode-go/hy4-flash");
  applyFamilyAliases(editor, CONFIG, targets, silent);
  const alias = editor.getModel("opencode-go", "hy-flash-300k");
  assert.equal(alias?.modelID, "hy4-flash");
  assert.equal(alias?.name, "Hy Flash (300k)");
  assert.equal(alias?.limit?.context, 300000);
  assert.deepEqual(editor.updates, ["opencode-go/hy-flash-300k"]);
});

test("a disabled family rule is fully inert (generic)", async () => {
  const { applyFamilyAliases, familyCandidates, selectFamilyTargets } = await pluginModule();
  const disabledConfig = structuredClone(CONFIG);
  disabledConfig.familyAliases.families["opencode-go/hy-flash"].disabled = true;
  const editor = fakeProviderEditor([
    model("opencode-go", "hy4-flash", "hy-flash"),
  ]);
  const targets = selectFamilyTargets(
    familyCandidates(editor, disabledConfig.familyAliases.families),
    disabledConfig,
    new Set(),
  );
  assert.equal(targets["hy-flash-300k"], undefined, "disabled rule is inert");
  applyFamilyAliases(editor, disabledConfig, { "hy-flash-300k": "opencode-go/hy4-flash" }, silent);
  assert.equal(editor.getModel("opencode-go", "hy-flash-300k"), undefined);
  assert.deepEqual(editor.updates, []);
});

test("versionTuple parses all seven families; compareVersions orders numeric tuples", () => {
  const { "openai/gpt-luna": luna, "openai/gpt-terra": terra,
    "openai/gpt-sol": sol, "openai/gpt-astra": astra,
    "opencode-go/deepseek-flash": deepseek, "opencode-go/hy-flash": hy,
    "opencode-go/muse-ember": muse } = FAMILIES;
  assert.deepEqual(versionTuple(luna.versionPattern, "gpt-6-luna"), [6]);
  assert.deepEqual(versionTuple(luna.versionPattern, "gpt-5.6-luna"), [5, 6]);
  assert.deepEqual(versionTuple(terra.versionPattern, "gpt-6.1-terra"), [6, 1]);
  assert.deepEqual(versionTuple(sol.versionPattern, "gpt-6.2-sol"), [6, 2]);
  assert.deepEqual(versionTuple(astra.versionPattern, "gpt-6.3-astra"), [6, 3]);
  // Healthcare harness variants are pattern-excluded, never version candidates.
  assert.equal(versionTuple(luna.versionPattern, "gpt-6-luna-healthcare"), undefined);
  assert.equal(versionTuple(terra.versionPattern, "gpt-6.1-terra-healthcare"), undefined);
  assert.equal(versionTuple(sol.versionPattern, "gpt-6.2-sol-healthcare"), undefined);
  assert.equal(versionTuple(astra.versionPattern, "gpt-6.3-astra-healthcare"), undefined);
  assert.equal(versionTuple(sol.versionPattern, "gpt-6.2-sol-healthcare-v2"), undefined);
  assert.equal(versionTuple(astra.versionPattern, "gpt-6.3-astra-healthcare-free"), undefined);
  assert.deepEqual(versionTuple(deepseek.versionPattern, "deepseek-v4.1-flash"), [4, 1]);
  assert.deepEqual(versionTuple(deepseek.versionPattern, "deepseek-v5-flash"), [5]);
  assert.deepEqual(versionTuple(hy.versionPattern, "hy4-flash"), [4]);
  assert.deepEqual(versionTuple(hy.versionPattern, "hy5-flash"), [5]);
  assert.deepEqual(versionTuple(hy.versionPattern, "hy5.1-flash-preview"), [5, 1]);
  assert.deepEqual(versionTuple(hy.versionPattern, "hy5-flash-rc1"), [5]);
  assert.deepEqual(versionTuple(muse.versionPattern, "muse-ember-1.1"), [1, 1]);
  assert.deepEqual(versionTuple(muse.versionPattern, "muse-ember-2"), [2]);
  // The deprecated free twin is never a paid-family candidate.
  assert.equal(versionTuple(muse.versionPattern, "muse-ember-1.1-free"), undefined);
  assert.equal(versionTuple("hy(?<version>\\d+)", "hy5-flash"), undefined);
  assert.equal(versionTuple(hy.versionPattern, `hy${"9".repeat(30)}-flash`), undefined);
  for (const bad of ["gpt-luna", "gpt-x-luna", "hy-flash", "deepseek-vflash", "hy4", ""])
    assert.equal(versionTuple(hy.versionPattern, bad), undefined, bad);
  assert.equal(compareVersions([4, 1], [5]), -1, "DeepSeek v4.1 < v5");
  assert.equal(compareVersions([5], [4, 1]), 1);
  assert.equal(compareVersions([4], [5]), -1, "Hy4 < Hy5");
  assert.equal(compareVersions([6], [6, 1]), -1, "gpt-6 < gpt-6.1");
  assert.equal(compareVersions([6, 1], [6]), 1);
  assert.equal(compareVersions([6, 0], [6]), 0, "zero padding");
  assert.equal(compareVersions([], []), 0);
});

test("familyCandidates uses the registered provider catalog only", async () => {
  const { familyCandidates } = await pluginModule();
  const editor = fakeProviderEditor([
    model("openai", "gpt-5.6-luna", "gpt-luna"),
    model("openai", "gpt-6-luna", "gpt-luna"),
    model("openai", "gpt-6-luna-preview", "gpt-luna", { status: "beta" }),
    model("openai", "gpt-6.1-luna-rc1", "gpt-luna"),
    model("openai", "gpt-7-luna", "gpt-luna", { status: "deprecated" }),
    model("openai", "gpt-7-luna", "gpt-luna", { status: "active", modelID: "gpt-6-luna" }),
    model("openai", "gpt-8-luna", "gpt-luna", { status: "mystery" }),
    model("synthetic", "gpt-9-luna", "gpt-luna"),
    model("opencode-go", "hy4-flash", "hy-flash"),
    model("opencode-go", "hy-flash-300k", "hy-flash", { modelID: "hy4-flash" }),
    model("opencode-go", "deepseek-v4.1-flash", "deepseek-flash"),
  ]);
  const messages = [];
  const found = familyCandidates(editor, FAMILIES, (m) => messages.push(m));
  assert.deepEqual(
    found.filter((c) => c.family === "gpt-luna").map((c) => [c.model.id, c.rank]),
    [
      ["gpt-5.6-luna", 1],
      ["gpt-6-luna", 1],
      ["gpt-6-luna-preview", 0],
      ["gpt-6.1-luna-rc1", 0],
    ],
  );
  assert.ok(
    messages.some((m) => /gpt-8-luna: unknown status mystery/.test(m)),
    "an unknown status is skipped with a diagnostic instead of throwing",
  );
  assert.deepEqual(found.filter((c) => c.providerID === "synthetic"), []);
  assert.deepEqual(found.filter((c) => c.model.id.endsWith("-300k")), []);
  assert.equal(found.length, 6);
  const missing = fakeProviderEditor([]);
  assert.deepEqual(familyCandidates(missing, FAMILIES), []);
});

test("selection: highest stable version wins per family; singleton gets an alias", async () => {
  const { familyCandidates, selectFamilyTargets } = await pluginModule();
  const editor = fakeProviderEditor([
    model("openai", "gpt-5.6-luna", "gpt-luna"),
    model("openai", "gpt-6-luna", "gpt-luna"),
    model("openai", "gpt-6-luna-healthcare", "gpt-luna"),
    model("openai", "gpt-6-luna-preview", "gpt-luna", { status: "beta" }),
    model("openai", "gpt-6.1-luna-rc1", "gpt-luna"),
    model("openai", "gpt-5.6-terra", "gpt-terra"),
    model("openai", "gpt-6.1-terra", "gpt-terra"),
    model("openai", "gpt-6.1-terra-healthcare", "gpt-terra"),
    model("openai", "gpt-6.2-sol", "gpt-sol"),
    model("openai", "gpt-6.2-sol-healthcare", "gpt-sol"),
    model("openai", "gpt-6.3-sol-preview", "gpt-sol", { status: "beta" }),
    model("openai", "gpt-6.2-sol-free", "gpt-sol"),
    model("openai", "gpt-6.3-astra", "gpt-astra"),
    model("openai", "gpt-6.3-astra-healthcare", "gpt-astra"),
    model("openai", "gpt-6.4-astra-preview", "gpt-astra", { status: "beta" }),
    model("openai", "gpt-6.3-astra-free", "gpt-astra"),
    model("opencode-go", "deepseek-v4.1-flash", "deepseek-flash"),
    model("opencode-go", "deepseek-v5-flash", "deepseek-flash"),
    model("opencode-go", "hy4-flash", "hy-flash"),
    model("opencode-go", "hy5-flash", "hy-flash"),
    model("opencode-go", "hy6-flash-beta", "hy-flash", { status: "beta" }),
  ]);
  const targets = selectFamilyTargets(familyCandidates(editor, FAMILIES), TEST_CONFIG, new Set());
  assert.deepEqual(targets, {
    "luna-272k": "openai/gpt-6-luna",
    "terra-272k": "openai/gpt-6.1-terra",
    "sol-272k": "openai/gpt-6.2-sol",
    "astra-272k": "openai/gpt-6.3-astra",
    "deepseek-flash-300k": "opencode-go/deepseek-v5-flash",
    "hy-flash-300k": "opencode-go/hy5-flash",
  });
  // One eligible candidate is still a selectable stable latest alias.
  const singleton = selectFamilyTargets(
    familyCandidates(fakeProviderEditor([model("opencode-go", "hy4-flash", "hy-flash")]), FAMILIES),
    TEST_CONFIG,
    new Set(),
  );
  assert.equal(singleton["hy-flash-300k"], "opencode-go/hy4-flash");
  assert.equal(singleton["luna-272k"], undefined, "no invented fallback");
});

test("prereleases, deprecated, ambiguous and missing targets fail closed with diagnostics", async () => {
  const { familyCandidates, selectFamilyTargets, applyFamilyAliases } = await pluginModule();
  const messages = [];
  const report = (m) => messages.push(m);
  const prerelease = [
    model("openai", "gpt-6-luna-preview", "gpt-luna", { status: "beta" }),
    model("openai", "gpt-7-luna", "gpt-luna", { status: "deprecated" }),
  ];
  const noStable = selectFamilyTargets(
    familyCandidates(fakeProviderEditor(prerelease), FAMILIES, report), TEST_CONFIG, new Set(),
    { "luna-272k": "openai/gpt-6-luna" }, report,
  );
  assert.equal(noStable["luna-272k"], "openai/gpt-6-luna", "last valid choice kept");
  assert.ok(messages.some((m) => /no stable candidate/.test(m)));
  // Two stable candidates with the same version are ambiguous, not a coin flip.
  const tied = [
    model("openai", "gpt-6.2-luna", "gpt-luna", { name: "A" }),
    model("openai", "gpt-6.2-luna-alt", "gpt-luna", { name: "B" }),
  ];
  const ambiguous = selectFamilyTargets(
    familyCandidates(fakeProviderEditor(tied), FAMILIES, report), TEST_CONFIG, new Set(),
    { "luna-272k": "openai/gpt-6-luna" }, report,
  );
  assert.equal(ambiguous["luna-272k"], "openai/gpt-6-luna", "last valid choice kept");
  assert.ok(messages.some((m) => /ambiguous top version/.test(m)));
  const editor = fakeProviderEditor(tied);
  const noCandidates = selectFamilyTargets([], TEST_CONFIG, new Set(), { "luna-272k": "openai/gpt-6-luna" });
  assert.equal(noCandidates["luna-272k"], "openai/gpt-6-luna");
  const messages2 = [];
  applyFamilyAliases(editor, TEST_CONFIG, { "luna-272k": "openai/gpt-9-luna" }, (m) => messages2.push(m));
  assert.equal(editor.updates.length, 0, "no alias for a model missing from the catalog");
  assert.ok(messages2.some((m) => /not in the provider catalog/.test(m)));
});

test("free tie-break is same provider/family and requires positive unlimited evidence", async () => {
  const { familyCandidates, selectFamilyTargets, freeModelEvidence } = await pluginModule();
  const paid = model("opencode-go", "hy5-flash", "hy-flash");
  const free = model("opencode-go", "hy5-flash-free", "hy-flash");
  const editor = fakeProviderEditor([paid, free]);
  const candidates = familyCandidates(editor, FAMILIES);
  const last = { "hy-flash-300k": "opencode-go/hy4-flash" };
  // Quota unknown: never select a Free candidate, and say why.
  const messages = [];
  const unknown = selectFamilyTargets(candidates, TEST_CONFIG, new Set(), last, (m) => messages.push(m));
  assert.equal(unknown["hy-flash-300k"], "opencode-go/hy5-flash");
  assert.ok(messages.some((m) => /quota not positively verified/.test(m)));
  // Cross-provider "unlimited" evidence cannot promote the Go free route.
  const cross = selectFamilyTargets(
    candidates, TEST_CONFIG, new Set(["opencode/hy5-flash-free"]), last,
  );
  assert.equal(cross["hy-flash-300k"], "opencode-go/hy5-flash");
  const evidence = freeModelEvidence({ freeModels: [
    { fullId: "opencode-go/hy5-flash-free", id: "hy5-flash-free", quota: "unlimited" },
    { fullId: "opencode/hy4-flash-free", id: "hy4-flash-free", unlimited: true },
    { fullId: "opencode-go/subq-savant-1.4-free", id: "x", unlimited: undefined },
    { fullId: "opencode-go/hy6-flash", id: "hy6-flash", quota: "limited" },
    null,
  ] }, FAMILIES);
  assert.deepEqual([...evidence.known], [
    "opencode-go/hy5-flash-free",
    "opencode-go/x",
    "opencode-go/hy6-flash",
  ]);
  assert.deepEqual([...evidence.unlimited], ["opencode-go/hy5-flash-free"]);
  const chosen = selectFamilyTargets(candidates, TEST_CONFIG, evidence.unlimited, last);
  assert.equal(chosen["hy-flash-300k"], "opencode-go/hy5-flash-free");

  // A tracked limited Free candidate with no `-free` suffix must not be
  // mistaken for a paid route or outrank the last known stable version.
  const noSuffixFree = model("opencode-go", "hy6-flash", "hy-flash");
  const mixed = familyCandidates(fakeProviderEditor([paid, noSuffixFree]), FAMILIES);
  const limited = selectFamilyTargets(
    mixed, TEST_CONFIG, new Set(), last, silent, evidence.known,
  );
  assert.equal(limited["hy-flash-300k"], "opencode-go/hy5-flash");
});

test("applyFamilyAliases copies catalog metadata and applies only rule caps/settings", async () => {
  const { familyCandidates, selectFamilyTargets, applyFamilyAliases } = await pluginModule();
  const openai = [
    model("openai", "gpt-5.6-luna", "gpt-luna", { name: "OLD", limit: { context: 900000 } }),
    model("openai", "gpt-6-luna", "gpt-luna", { name: "GPT 6 Luna", cost: [{ input: 0.1 }] }),
    model("openai", "gpt-6.1-terra", "gpt-terra"),
  ];
  const editor = fakeProviderEditor(openai);
  const targets = selectFamilyTargets(familyCandidates(editor, FAMILIES), TEST_CONFIG, new Set());
  applyFamilyAliases(editor, TEST_CONFIG, targets);
  const luna = editor.getModel("openai", "luna-272k");
  assert.equal(luna.modelID, "gpt-6-luna");
  assert.equal(luna.name, "Luna (272k)");
  assert.deepEqual(luna.limit, { context: 272000, input: 272000, output: 32000 });
  assert.equal(luna.settings.reasoningEffort, undefined);
  assert.equal(luna.settings.temperature, 0.2, "other settings survive");
  assert.deepEqual(luna.cost, [{ input: 0.1 }], "cost comes from the actual target");
  assert.deepEqual(luna.capabilities, { reasoning: true, tools: true });
  assert.deepEqual(luna.variants, [{ id: "high", settings: { reasoningEffort: "high" } }]);
  assert.equal(editor.getModel("openai", "terra-272k").limit.input, 272000);
  // Replay after a target change starts from fresh catalog metadata.
  applyFamilyAliases(editor, TEST_CONFIG, { "luna-272k": "openai/gpt-5.6-luna" });
  const replayed = editor.getModel("openai", "luna-272k");
  assert.equal(replayed.name, "Luna (272k)");
  assert.equal(replayed.modelID, "gpt-5.6-luna");
  assert.deepEqual(replayed.cost, [{ input: 1, output: 2, cache: { read: 0, write: 0 } }]);
  assert.deepEqual(replayed.limit, { context: 272000, input: 272000 });

  const lowerLimitEditor = fakeProviderEditor([
    model("openai", "gpt-7-luna", "gpt-luna", {
      limit: { context: 128000, input: 64000, output: 16000 },
    }),
  ]);
  applyFamilyAliases(lowerLimitEditor, TEST_CONFIG, {
    "luna-272k": "openai/gpt-7-luna",
  });
  assert.deepEqual(
    lowerLimitEditor.getModel("openai", "luna-272k").limit,
    { context: 128000, input: 64000, output: 16000 },
    "configured caps never raise a smaller catalog limit",
  );
});

test("visibility hides older versions, keeps latest at full context and same-version routes", async () => {
  const { applyFamilyAliases, familyCandidates, selectFamilyTargets } = await pluginModule();
  const editor = fakeProviderEditor([
    model("openai", "gpt-5.6-sol", "gpt-sol", { limit: { context: 900000 } }),
    model("openai", "gpt-6.1-sol", "gpt-sol"),
    model("openai", "gpt-6.2-sol", "gpt-sol", {
      limit: { context: 1048576, input: 500000 },
    }),
    model("openai", "gpt-6.4-sol-preview", "gpt-sol", { status: "preview" }),
    model("openai", "gpt-6.5-sol-beta-unknown", "gpt-sol", { status: "mystery" }),
    model("openai", "gpt-6.3-sol-deprecated", "gpt-sol", { status: "deprecated" }),
    model("openai", "gpt-5.8-sol-unknown", "gpt-sol", { status: "mystery" }),
    model("openai", "gpt-6.5-sol-unknown", "gpt-sol", { status: "mystery" }),
    model("openai", "gpt-6.2-sol-free", "gpt-sol"),
    model("openai", "gpt-6.2-sol-healthcare", "gpt-sol"),
    model("openai", "gpt-4-other", "gpt-other"),
  ]);
  const targets = selectFamilyTargets(familyCandidates(editor, FAMILIES), TEST_CONFIG, new Set());
  assert.equal(targets["sol-272k"], "openai/gpt-6.2-sol");
  applyFamilyAliases(editor, TEST_CONFIG, targets);
  assert.equal(editor.getModel("openai", "gpt-5.6-sol").enabled, false);
  assert.equal(editor.getModel("openai", "gpt-6.1-sol").enabled, false);
  assert.equal(editor.getModel("openai", "gpt-6.4-sol-preview").enabled, false);
  assert.equal(editor.getModel("openai", "gpt-6.5-sol-beta-unknown").enabled, false);
  assert.equal(editor.getModel("openai", "gpt-6.3-sol-deprecated").enabled, false);
  assert.notEqual(
    editor.getModel("openai", "gpt-5.8-sol-unknown").enabled,
    false,
    "lower unknown-status versions fail open",
  );
  assert.notEqual(
    editor.getModel("openai", "gpt-6.5-sol-unknown").enabled,
    false,
    "higher unknown-status versions fail open",
  );
  const latest = editor.getModel("openai", "gpt-6.2-sol");
  assert.equal(latest.enabled, true, "selected latest concrete source stays enabled");
  assert.deepEqual(latest.limit, { context: 1048576, input: 500000 }, "full context kept");
  assert.notEqual(
    editor.getModel("openai", "gpt-6.2-sol-free").enabled,
    false,
    "same-version route variant preserved",
  );
  assert.notEqual(
    editor.getModel("openai", "gpt-6.2-sol-healthcare").enabled,
    false,
    "pattern-excluded same-version variant preserved",
  );
  assert.notEqual(
    editor.getModel("openai", "gpt-4-other").enabled,
    false,
    "family without a configured rule untouched",
  );
  assert.equal(editor.getModel("openai", "sol-272k").modelID, "gpt-6.2-sol");
  assert.equal(editor.getModel("openai", "sol-272k").enabled, true);
});

test("family target advance retargets aliases, hides old latest and keeps worker functional", async () => {
  const { applyFamilyAliases, familyCandidates, selectFamilyTargets } = await pluginModule();
  const editor = fakeProviderEditor([
    model("opencode-go", "hy4-flash", "hy-flash"),
    model("opencode-go", "deepseek-v4.1-flash", "deepseek-flash"),
  ]);
  let targets = selectFamilyTargets(familyCandidates(editor, FAMILIES), TEST_CONFIG, new Set());
  applyWorkerAliases(editor, TEST_CONFIG, TEST_CONFIG.worker.targets.peak);
  applyFamilyAliases(editor, TEST_CONFIG, targets);
  assert.equal(editor.getModel("opencode-go", "hy-flash-300k").modelID, "hy4-flash");
  assert.equal(editor.getModel("opencode-go", "worker").modelID, "hy4-flash");

  editor.add(model("opencode-go", "hy5-flash", "hy-flash"));
  editor.add(model("opencode-go", "deepseek-v5-flash", "deepseek-flash"));
  targets = selectFamilyTargets(
    familyCandidates(editor, FAMILIES), TEST_CONFIG, new Set(), targets,
  );
  assert.equal(targets["hy-flash-300k"], "opencode-go/hy5-flash");
  assert.equal(targets["deepseek-flash-300k"], "opencode-go/deepseek-v5-flash");
  applyWorkerAliases(editor, TEST_CONFIG, TEST_CONFIG.worker.targets.peak);
  applyFamilyAliases(editor, TEST_CONFIG, targets);
  assert.equal(editor.getModel("opencode-go", "hy-flash-300k").modelID, "hy5-flash");
  assert.equal(editor.getModel("opencode-go", "deepseek-flash-300k").modelID, "deepseek-v5-flash");
  assert.equal(editor.getModel("opencode-go", "hy4-flash").enabled, false);
  assert.equal(editor.getModel("opencode-go", "deepseek-v4.1-flash").enabled, false);
  assert.equal(editor.getModel("opencode-go", "hy5-flash").enabled, true);
  assert.equal(editor.getModel("opencode-go", "deepseek-v5-flash").enabled, true);

  // The configured worker peak target hy4-flash is now hidden, but both worker
  // aliases remain selectable and forward to it; replay after hiding still works.
  for (const [alias, context] of [["worker", undefined], ["worker-300k", 300000]]) {
    const draft = editor.getModel("opencode-go", alias);
    assert.equal(draft.enabled, true, alias);
    assert.equal(draft.modelID, "hy4-flash", alias);
    if (context) assert.equal(draft.limit.context, context);
  }
  applyWorkerAliases(editor, TEST_CONFIG, TEST_CONFIG.worker.targets.peak);
  assert.equal(editor.getModel("opencode-go", "worker").enabled, true);
  assert.equal(editor.getModel("opencode-go", "worker-300k").enabled, true);
  assert.equal(editor.getModel("opencode-go", "worker-300k").modelID, "hy4-flash");
  assert.equal(editor.getModel("opencode-go", "hy4-flash").enabled, false);
});

test("visibility fails open on ambiguous, stale or missing targets", async () => {
  const { applyFamilyAliases, familyCandidates, selectFamilyTargets } = await pluginModule();
  const ambiguous = fakeProviderEditor([
    model("opencode-go", "hy3-flash", "hy-flash"),
    model("opencode-go", "hy4-flash", "hy-flash"),
    model("opencode-go", "hy5-flash", "hy-flash"),
    model("opencode-go", "hy5-flash-alt", "hy-flash"),
  ]);
  const last = { "hy-flash-300k": "opencode-go/hy4-flash" };
  const messages = [];
  const targets = selectFamilyTargets(
    familyCandidates(ambiguous, FAMILIES, (m) => messages.push(m)),
    TEST_CONFIG, new Set(), last, (m) => messages.push(m),
  );
  assert.equal(targets["hy-flash-300k"], "opencode-go/hy4-flash", "last target kept");
  assert.ok(messages.some((m) => /ambiguous top version/.test(m)));
  applyFamilyAliases(ambiguous, TEST_CONFIG, targets);
  for (const id of ["hy3-flash", "hy4-flash", "hy5-flash", "hy5-flash-alt"])
    assert.notEqual(ambiguous.getModel("opencode-go", id).enabled, false, id);

  const missing = fakeProviderEditor([
    model("opencode-go", "hy3-flash", "hy-flash"),
    model("opencode-go", "hy4-flash", "hy-flash"),
  ]);
  applyFamilyAliases(
    missing, TEST_CONFIG, { "hy-flash-300k": "opencode-go/hy9-flash" },
    silent,
  );
  assert.equal(missing.getModel("opencode-go", "hy-flash-300k"), undefined);
  for (const id of ["hy3-flash", "hy4-flash"])
    assert.notEqual(missing.getModel("opencode-go", id).enabled, false, id);
});

test("family runtime keeps last quota evidence on a failed refresh", async () => {
  const { createFamilyRuntime } = await pluginModule();
  const runtime = createFamilyRuntime(TEST_CONFIG);
  assert.deepEqual([...runtime.freeIDs], []);
  runtime.refresh(undefined);
  assert.deepEqual([...runtime.freeIDs], []);
  runtime.refresh({ freeModels: [{ fullId: "opencode-go/hy5-flash-free", id: "hy5-flash-free", unlimited: true }] });
  assert.deepEqual([...runtime.freeIDs], ["opencode-go/hy5-flash-free"]);
  runtime.refresh(null);
  assert.deepEqual([...runtime.freeIDs], ["opencode-go/hy5-flash-free"], "last evidence kept");
  runtime.refresh({ freeModels: [] });
  assert.deepEqual([...runtime.freeIDs], [], "withdrawn evidence clears the route");
});

test("plugin setup owns aliases, never switches sessions and reloads only on change", async () => {
  const { familyCandidates, selectFamilyTargets } = await pluginModule();
  const plugin = (await import(INDEX)).default;
  assert.equal(plugin.id, "model-allowlist");
  const catalog = [
    model("openai", "gpt-6-luna", "gpt-luna"),
    model("openai", "gpt-6.1-terra", "gpt-terra"),
    model("openai", "gpt-6.2-sol", "gpt-sol"),
    model("openai", "gpt-6.3-astra", "gpt-astra"),
    model("opencode-go", "deepseek-v4.1-flash", "deepseek-flash"),
    model("opencode-go", "hy4-flash", "hy-flash"),
  ];
  const editor = fakeProviderEditor(catalog);
  const expected = selectFamilyTargets(familyCandidates(editor, FAMILIES), TEST_CONFIG, new Set());
  assert.equal(expected["deepseek-flash-300k"], "opencode-go/deepseek-v4.1-flash");

  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = [];
  let requests = 0;
  let modelReloads = 0;
  globalThis.fetch = async () => {
    requests++;
    return { ok: true, status: 200, json: async () => ({ peakRules: {} }) };
  };
  globalThis.setTimeout = (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; };
  globalThis.clearTimeout = silent;
  try {
    const modelEditor = {
      list: () => [],
      update: silent,
    };
    let providerTransform;
    const ctx = {
      // No session property anywhere: a session.switchModel call would throw.
      model: { transform: async () => {}, reload: async () => { modelReloads++; } },
      provider: {
        transform: async (fn) => { providerTransform = fn; fn(editor); },
        reload: async () => { providerTransform(editor); },
      },
    };
    const cleanup = await plugin.setup(ctx);
    assert.equal(requests, 1, "one bounded setup fetch, reused for quota evidence");
    assert.deepEqual(editor.updates, [
      "opencode-go/worker",
      "opencode-go/worker-300k",
      "openai/luna-272k",
      "openai/terra-272k",
      "openai/sol-272k",
      "openai/astra-272k",
      "opencode-go/deepseek-flash-300k",
      "opencode-go/hy-flash-300k",
    ]);
    // Assert forwarding only for aliases setup owns (all shipped rules are
    // enabled; a disabled rule would be skipped by selector and writer).
    const ownedAliases = new Set(
      Object.values(SHIPPED)
        .filter((rule) => !rule.disabled)
        .map((rule) => rule.alias),
    );
    for (const [alias, target] of Object.entries(expected)) {
      if (!ownedAliases.has(alias)) continue;
      const providerID = target.split("/")[0];
      assert.equal(editor.getModel(providerID, alias).modelID, target.split("/")[1]);
    }
    assert.equal(expected["hy-flash-300k"], "opencode-go/hy4-flash");
    assert.equal(
      editor.getModel("opencode-go", "hy-flash-300k")?.modelID,
      "hy4-flash",
      "setup writes the plugin-owned hy-flash-300k alias forwarding to hy4-flash",
    );
    assert.equal(editor.getModel("opencode-go", "hy-flash-300k")?.limit?.context, 300000);
    assert.equal(editor.getModel("openai", "luna-272k").limit.input, 272000);
    assert.equal(editor.getModel("openai", "sol-272k").limit.input, 272000);
    assert.equal(editor.getModel("openai", "astra-272k").limit.context, 272000);
    assert.equal(editor.getModel("openai", "sol-272k").name, "Sol (272k)");
    assert.equal(editor.getModel("openai", "astra-272k").name, "Astra (272k)");
    assert.equal(timers.length, 1, "one daily wake, no per-minute polling");
    assert.ok(timers[0].ms >= 1000 && timers[0].ms <= 86400000);
    // A newer catalog version arriving after setup is discovered at the next
    // scheduled refresh; the alias and model list update without polling.
    editor.add(model("opencode-go", "deepseek-v5-flash", "deepseek-flash"));
    await timers[0].fn();
    assert.equal(editor.getModel("opencode-go", "deepseek-flash-300k").modelID, "deepseek-v5-flash");
    assert.equal(editor.getModel("opencode-go", "deepseek-v4.1-flash").enabled, false);
    assert.equal(editor.getModel("opencode-go", "deepseek-v5-flash").enabled, true);
    assert.equal(requests, 2, "one tracker fetch per scheduled wake");
    assert.equal(modelReloads, 1, "reload model listing only for a changed target");
    // A failed source refresh keeps the last valid target and does not reload.
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    await timers[1].fn();
    assert.equal(editor.getModel("opencode-go", "deepseek-flash-300k").modelID, "deepseek-v5-flash");
    assert.equal(modelReloads, 1, "no extra model reload after a failed refresh");
    cleanup();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});
