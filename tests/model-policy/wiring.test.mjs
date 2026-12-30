import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolveContextCapConfig } from "../../.agents/plugins/model-policy/policy.mjs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Stub index.ts's only OpenCode import before importing it dynamically.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@opencode/plugin")
      return { url: "stub:opencode-plugin-350k", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "stub:opencode-plugin-350k")
      return {
        format: "module",
        source: "export const Plugin = { define: (def) => def }",
        shortCircuit: true,
      };
    return nextLoad(url, context);
  },
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Never let a developer's real external config change test expectations.
let tempHome, savedExplicit, savedXdg, originalFetch;
before(() => {
  tempHome = mkdtempSync(join(tmpdir(), "model-policy-test-"));
  savedExplicit = process.env.OPENCODE_MODEL_POLICY_CONFIG;
  savedXdg = process.env.XDG_CONFIG_HOME;
  delete process.env.OPENCODE_MODEL_POLICY_CONFIG;
  process.env.XDG_CONFIG_HOME = tempHome;
  originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ freeModels: [] }) });
});
after(() => {
  if (savedExplicit === undefined) delete process.env.OPENCODE_MODEL_POLICY_CONFIG;
  else process.env.OPENCODE_MODEL_POLICY_CONFIG = savedExplicit;
  if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = savedXdg;
  rmSync(tempHome, { recursive: true, force: true });
  globalThis.fetch = originalFetch;
});
const PLUGIN_DIR = join(ROOT, ".agents", "plugins", "model-policy");
const CODE = readFileSync(join(PLUGIN_DIR, "index.ts"), "utf8");
const CONFIG = resolveContextCapConfig((({providerIDs, contextCap}) => ({providerIDs, contextCap}))(JSON.parse(readFileSync(join(PLUGIN_DIR, "config.json"), "utf8"))));
const INDEX = "../../.agents/plugins/model-policy/index.ts";

const model = (id, name) => ({
  id,
  modelID: id,
  providerID: "opencode-go",
  name,
  enabled: true,
  limit: { context: 1000000, input: 500000 },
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
        records.get(providerID).models.set(id, draft);
        updates.push(`${providerID}/${id}`);
      },
    },
  };
}

test("config.json has the agreed values", () => {
  assert.deepEqual(CONFIG, {
    providerIDs: ["opencode-go", "opencode"],
    contextCap: 350000,
    aliasSuffix: "-350k",
    nameSuffix: " (350k)",
  });
});

test("index.ts owns both hooks, no session switch or timer", () => {
  assert.match(CODE, /from "\.\/policy\.mjs"/);
  assert.match(CODE, /loadModelConfig\(\)/);
  assert.match(CODE, /ctx\.provider\.transform\(/);
  assert.match(CODE, /applyCappedAliases\(provider, config\)/);
  assert.match(CODE, /applyLabelRenames\(provider, config\)/);
  assert.match(CODE, /console\.error/);
  assert.doesNotMatch(CODE, /switchModel/);
  assert.match(CODE, /ctx\.model\.transform/);
  assert.doesNotMatch(CODE, /setTimeout/);
});

test("plugin id and setup applies aliases through ctx.provider.transform", async () => {
  const plugin = (await import(INDEX)).default;
  assert.equal(plugin.id, "model-policy");
  const editor = fakeProviderEditor([
    model("a-big", "A Big 1214"),
    model("deepseek-v4.1-flash", "DeepSeek V4.1 Flash 1214"),
  ]);
  editor.add(model("deepseek-flash-350k", "DeepSeek Flash (350k)"));
  editor.getModel("opencode-go", "deepseek-flash-350k").modelID = "deepseek-v4.1-flash";
  editor.getModel("opencode-go", "deepseek-flash-350k").limit.context = 350000;

  let transformCalls = 0;
  const ctx = {
    model: { transform: async () => {} },
    provider: {
      transform: async (fn) => {
        transformCalls++;
        fn(editor);
      },
    },
  };
  await plugin.setup(ctx);
  assert.equal(transformCalls, 1);
  assert.deepEqual(editor.updates, [
    "opencode-go/a-big",
    "opencode-go/deepseek-v4.1-flash",
    "opencode-go/a-big-350k",
  ]);
  assert.equal(editor.getModel("opencode-go", "a-big").name, "A Big (1M)");
  assert.equal(
    editor.getModel("opencode-go", "deepseek-v4.1-flash").name,
    "DeepSeek Flash (1M)",
  );
  assert.equal(
    editor.getModel("opencode-go", "deepseek-flash-350k").name,
    "DeepSeek Flash (350k)",
  );
  assert.equal(editor.getModel("opencode-go", "a-big-350k").name, "A Big (350k)");
  assert.equal(editor.getModel("opencode-go", "a-big-350k").limit.context, 350000);
});

test("setup logs a diagnostic instead of throwing when a transform fails", async () => {
  const plugin = (await import(INDEX)).default;
  const original = console.error;
  const messages = [];
  console.error = (...args) => messages.push(args.join(" "));
  try {
    const ctx = {
      model: { transform: async () => {} },
    provider: {
        transform: async (fn) => {
          fn({ list: () => { throw new Error("boom") }, models: { update() {} } });
        },
      },
    };
    await plugin.setup(ctx);
    assert.ok(messages.some((m) => /model-policy/.test(m)), "diagnostic logged");
  } finally {
    console.error = original;
  }
});

test("actual setup reads user-level config outside the plugin, then explicit file wins", async () => {
  const plugin = (await import(INDEX)).default;
  const path = join(tempHome, "opencode");
  mkdirSync(path, { recursive: true });
  const optional = join(path, "model-policy.json");
  const explicit = join(tempHome, "alternative.json");
  writeFileSync(optional, JSON.stringify({ contextCap: 250000 }));
  writeFileSync(explicit, JSON.stringify({ contextCap: 345678 }));
  const run = async () => {
    const editor = fakeProviderEditor([model("a-big", "A Big 1214")]);
    await plugin.setup({ model: { transform: async () => {} }, provider: { transform: async (fn) => fn(editor) } });
    return editor;
  };
  try {
    let editor = await run();
    assert.equal(editor.getModel("opencode-go", "a-big-250k").limit.context, 250000);
    assert.equal(editor.getModel("opencode-go", "a-big-350k"), undefined);
    process.env.OPENCODE_MODEL_POLICY_CONFIG = explicit;
    editor = await run();
    assert.equal(editor.getModel("opencode-go", "a-big-345678").limit.context, 345678);
    assert.equal(editor.getModel("opencode-go", "a-big-345678").name, "A Big (345678)");
    assert.equal(editor.getModel("opencode-go", "a-big-250k"), undefined);
  } finally {
    delete process.env.OPENCODE_MODEL_POLICY_CONFIG;
    rmSync(optional);
    rmSync(explicit);
  }
});

test("invalid or absent explicitly requested config does not fall back to larger default", async () => {
  const plugin = (await import(INDEX)).default;
  const path = join(tempHome, "invalid.json");
  const original = console.error;
  const diagnostics = [];
  console.error = (...args) => diagnostics.push(args.join(" "));
  process.env.OPENCODE_MODEL_POLICY_CONFIG = path;
  try {
    for (const invalid of [undefined, "{", "null", '{"contextCap":0}',
      '{"contextCap":-1}', '{"contextCap":1.5}', '{"contextCap":"200000"}',
      '{"contextCap":9007199254740992}', '{"aliasSuffix":"-350k"}',
      '{"providerIDs":[""]}', '{"providerIDs":["a","a"]}', '{"modules":{"allowlist":"no"}}', '{"modules":{"unknown":true}}', '{"policies":{"openai":{"enabled":[],"disabled":[],"limits":{"x":{"context":0}}}}}']) {
      if (invalid !== undefined) writeFileSync(path, invalid);
      let transformCalls = 0;
      await plugin.setup({ model: { transform: async () => {} }, provider: { transform: async () => { transformCalls++; } } });
      assert.equal(transformCalls, 0, String(invalid));
    }
    assert.equal(diagnostics.filter(x => x.includes("configuration rejected")).length, 14);
  } finally {
    console.error = original;
    delete process.env.OPENCODE_MODEL_POLICY_CONFIG;
    rmSync(path, { force: true });
  }
});
