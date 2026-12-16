import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Stub index.ts's only OpenCode import before importing it dynamically.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@opencode/plugin")
      return { url: "stub:opencode-plugin-300k", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "stub:opencode-plugin-300k")
      return {
        format: "module",
        source: "export const Plugin = { define: (def) => def }",
        shortCircuit: true,
      };
    return nextLoad(url, context);
  },
});

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PLUGIN_DIR = join(ROOT, ".agents", "plugins", "model-300k");
const CODE = readFileSync(join(PLUGIN_DIR, "index.ts"), "utf8");
const CONFIG = JSON.parse(readFileSync(join(PLUGIN_DIR, "config.json"), "utf8"));
const INDEX = "../../.agents/plugins/model-300k/index.ts";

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
    providerID: "opencode-go",
    contextCap: 300000,
    aliasSuffix: "-300k",
    nameSuffix: " (300k)",
    labelProviderIDs: ["opencode-go", "opencode"],
  });
});

test("index.ts: provider transform only, no switch/fetch/timer/model transform", () => {
  assert.match(CODE, /from "\.\/policy\.mjs"/);
  assert.match(CODE, /readFileSync\(new URL\("\.\/config\.json", import\.meta\.url\)/);
  assert.match(CODE, /ctx\.provider\.transform\(/);
  assert.match(CODE, /applyCappedAliases\(editor, config\)/);
  assert.match(CODE, /applyLabelRenames\(editor, config\)/);
  assert.match(CODE, /console\.error/);
  assert.doesNotMatch(CODE, /switchModel/);
  assert.doesNotMatch(CODE, /fetch\(/);
  assert.doesNotMatch(CODE, /setTimeout/);
  assert.doesNotMatch(CODE, /model\.transform/);
});

test("plugin id and setup applies aliases through ctx.provider.transform", async () => {
  const plugin = (await import(INDEX)).default;
  assert.equal(plugin.id, "model-300k");
  const editor = fakeProviderEditor([
    model("a-big", "A Big 1214"),
    model("deepseek-v4.1-flash", "DeepSeek V4.1 Flash 1214"),
  ]);
  editor.add(model("deepseek-flash-300k", "DeepSeek Flash (300k)"));
  editor.getModel("opencode-go", "deepseek-flash-300k").modelID = "deepseek-v4.1-flash";
  editor.getModel("opencode-go", "deepseek-flash-300k").limit.context = 300000;

  let transformCalls = 0;
  const ctx = {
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
    "opencode-go/a-big-300k",
  ]);
  assert.equal(editor.getModel("opencode-go", "a-big").name, "A Big (1M)");
  assert.equal(
    editor.getModel("opencode-go", "deepseek-v4.1-flash").name,
    "DeepSeek Flash (1M)",
  );
  assert.equal(
    editor.getModel("opencode-go", "deepseek-flash-300k").name,
    "DeepSeek Flash (300k)",
  );
  assert.equal(editor.getModel("opencode-go", "a-big-300k").name, "A Big (300k)");
  assert.equal(editor.getModel("opencode-go", "a-big-300k").limit.context, 300000);
});

test("setup logs a diagnostic instead of throwing when a transform fails", async () => {
  const plugin = (await import(INDEX)).default;
  const original = console.error;
  const messages = [];
  console.error = (...args) => messages.push(args.join(" "));
  try {
    const ctx = {
      provider: {
        transform: async (fn) => {
          fn({ list: () => { throw new Error("boom") }, models: { update() {} } });
        },
      },
    };
    await plugin.setup(ctx);
    assert.ok(messages.some((m) => /model-300k/.test(m)), "diagnostic logged");
  } finally {
    console.error = original;
  }
});
