import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readBundledConfig, resolveModelConfig } from "../../.agents/plugins/model-policy/policy.mjs";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@opencode/plugin")
      return { url: "stub:opencode-plugin-family", shortCircuit: true };
    return nextResolve(specifier);
  },
  load(url, context, nextLoad) {
    if (url === "stub:opencode-plugin-family")
      return {
        format: "module",
        source: "export const Plugin = { define: (def) => def }",
        shortCircuit: true,
      };
    return nextLoad(url);
  },
});

const INDEX = "../../.agents/plugins/model-policy/index.ts";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Never let a developer's real external config change test expectations.
let tempHome, savedExplicit, savedXdg;
before(() => {
  tempHome = mkdtempSync(join(tmpdir(), "model-policy-test-"));
  savedExplicit = process.env.OPENCODE_MODEL_POLICY_CONFIG;
  savedXdg = process.env.XDG_CONFIG_HOME;
  delete process.env.OPENCODE_MODEL_POLICY_CONFIG;
  process.env.XDG_CONFIG_HOME = tempHome;
});
after(() => {
  if (savedExplicit === undefined) delete process.env.OPENCODE_MODEL_POLICY_CONFIG;
  else process.env.OPENCODE_MODEL_POLICY_CONFIG = savedExplicit;
  if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = savedXdg;
  rmSync(tempHome, { recursive: true, force: true });
});
const { policies, familyAliases } = resolveModelConfig(readBundledConfig());
const CONFIG = { policies, familyAliases };

const pluginModule = async () => {
  const mod = await import(INDEX);
  return { ...mod, applyFamilyAliases(editor, config, targets, report) {
    const written = mod.applyFamilyAliases(editor, config, targets, report);
    mod.applyFamilyVisibility(editor, config, targets, written);
    return written;
  }};
};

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
  ...extra,
});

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
    add(m) {
      if (!records.has(m.providerID))
        records.set(m.providerID, { provider: { id: m.providerID }, models: new Map() });
      records.get(m.providerID).models.set(m.id, m);
    },
  };
}

const silent = () => {};

test("alias fallback: a missing last-known target writes no alias", async () => {
  const { applyFamilyAliases } = await pluginModule();
  const editor = fakeProviderEditor([
    model("opencode-go", "hy4-flash", "hy-flash"),
  ]);
  applyFamilyAliases(editor, CONFIG, { "hy-flash-350k": "opencode-go/hy9-flash" }, silent);
  assert.equal(editor.getModel("opencode-go", "hy-flash-350k"), undefined);
  assert.deepEqual(editor.updates, []);
});

test("alias fallback: a disabled last-known target still forwards its alias", async () => {
  const { applyFamilyAliases } = await pluginModule();
  const editor = fakeProviderEditor([
    model("opencode-go", "hy4-flash", "hy-flash", { enabled: false }),
  ]);
  applyFamilyAliases(editor, CONFIG, { "hy-flash-350k": "opencode-go/hy4-flash" }, silent);
  const alias = editor.getModel("opencode-go", "hy-flash-350k");
  assert.equal(alias?.modelID, "hy4-flash");
  assert.equal(alias?.enabled, true);
});

test("alias fallback: a deprecated last-known target still forwards its alias", async () => {
  const { applyFamilyAliases } = await pluginModule();
  const editor = fakeProviderEditor([
    model("opencode-go", "hy4-flash", "hy-flash", { status: "deprecated" }),
  ]);
  applyFamilyAliases(editor, CONFIG, { "hy-flash-350k": "opencode-go/hy4-flash" }, silent);
  const alias = editor.getModel("opencode-go", "hy-flash-350k");
  assert.equal(alias?.modelID, "hy4-flash");
});

test("alias fallback: lazy provider transform applies aliases after setup", async () => {
  const plugin = (await import(INDEX)).default;
  const editor = fakeProviderEditor([
    model("opencode-go", "hy4-flash", "hy-flash"),
  ]);
  let providerTransform;
  const ctx = {
    model: { transform: async (fn) => { fn({ list: () => [], update: silent }); } },
    provider: {
      transform: async (fn) => { providerTransform = fn; },
    },
  };
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ freeModels: [] }) });
  try {
    await plugin.setup(ctx);
    assert.equal(typeof providerTransform, "function", "setup waits for the provider transform");
    await providerTransform(editor);
    assert.equal(editor.getModel("opencode-go", "hy-flash-350k")?.modelID, "hy4-flash");
  } finally {
    delete globalThis.fetch;
  }
});