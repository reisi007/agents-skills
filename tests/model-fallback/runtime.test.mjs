import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// The plugin's only OpenCode import is stubbed: this exercises the real
// index.ts hook wiring offline without a running OpenCode runtime.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@opencode/plugin")
      return { url: "stub:opencode-plugin", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "stub:opencode-plugin")
      return {
        format: "module",
        source: "export const Plugin = { define: (def) => def }",
        shortCircuit: true,
      };
    return nextLoad(url, context);
  },
});

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const plugin = (await import("../../.agents/plugins/model-fallback/index.ts"))
  .default;

const OPENAI = ["astra", "sol", "terra", "luna"].map((name) => ({
  providerID: "openai",
  id: `${name}-latest-272`,
  enabled: true,
}));
const CATALOG = [
  ...OPENAI,
  { providerID: "opencode-go", id: "deepseek-flash-latest", enabled: true },
  { providerID: "opencode", id: "muse-ember-1.1-free-300k", enabled: true },
];
const ASTRA = { providerID: "openai", id: "astra-latest-272" };

function runtime(models = CATALOG, selected = ASTRA) {
  const hooks = {};
  const calls = { list: 0, agent: 0, switches: [] };
  const ctx = {
    model: {
      list: async () => {
        calls.list++;
        return { location: {}, data: models };
      },
    },
    agent: {
      get: async ({ agentID }) => {
        calls.agent++;
        return { location: {}, data: { id: agentID, model: selected } };
      },
    },
    session: {
      hook: async (name, callback) => {
        hooks[name] = callback;
      },
      get: async () => ({ model: selected }),
      switchModel: async ({ sessionID, model }) => {
        calls.switches.push({ sessionID, model });
      },
    },
  };
  return { hooks, calls, ctx };
}

const quota = (model) => ({
  sessionID: "session-1",
  model,
  error: { type: "provider.quota", message: "quota exhausted" },
  attempt: 1,
  decision: { retry: false },
});

test("resolve hook: no catalog read while the selected model is not cooling", async () => {
  const { hooks, calls, ctx } = runtime();
  await plugin.setup(ctx);

  const event = { sessionID: "session-1", model: { ...ASTRA } };
  await hooks["experimental.model.resolve"](event);

  assert.deepEqual(event.model, ASTRA);
  assert.equal(calls.list, 0);
  assert.deepEqual(calls.switches, []);
});

test("resolve hook: a cooling model without a chain does not read the catalog", async () => {
  const unknown = { providerID: "openai", id: "not-in-a-chain" };
  const { hooks, calls, ctx } = runtime(CATALOG, unknown);
  await plugin.setup(ctx);

  const failed = quota(unknown);
  await hooks.retry(failed);
  assert.deepEqual(failed.decision, { retry: false });

  const before = calls.list;
  const event = { sessionID: "session-1", model: { ...unknown } };
  await hooks["experimental.model.resolve"](event);

  assert.deepEqual(event.model, unknown);
  assert.equal(calls.list, before);
});

test("retry hook: same-provider pick retries transparently and never switches", async () => {
  const { hooks, calls, ctx } = runtime();
  await plugin.setup(ctx);

  const failed = quota(ASTRA);
  await hooks.retry(failed);
  assert.deepEqual(failed.decision, { retry: true, delay: 0 });
  assert.deepEqual(calls.switches, []);

  const event = { sessionID: "session-1", model: { ...ASTRA } };
  await hooks["experimental.model.resolve"](event);
  assert.deepEqual(event.model, { providerID: "openai", id: "sol-latest-272" });
  assert.deepEqual(calls.switches, []);
});

test("retry hook: unavailable candidate is skipped", async () => {
  const models = CATALOG.map((model) =>
    model.id === "sol-latest-272" ? { ...model, enabled: false } : model,
  );
  const { hooks, ctx } = runtime(models);
  await plugin.setup(ctx);

  const failed = quota(ASTRA);
  await hooks.retry(failed);
  assert.deepEqual(failed.decision, { retry: true, delay: 0 });

  const event = { sessionID: "session-1", model: { ...ASTRA } };
  await hooks["experimental.model.resolve"](event);
  assert.deepEqual(event.model, { providerID: "openai", id: "terra-latest-272" });
});

test("retry hook: exhausting the OpenAI chain switches the session cross-provider", async () => {
  const { hooks, calls, ctx } = runtime();
  await plugin.setup(ctx);

  for (const id of ["astra", "sol", "terra", "luna"]) {
    const failed = quota({ providerID: "openai", id: `${id}-latest-272` });
    await hooks.retry(failed);
    assert.deepEqual(failed.decision, { retry: true, delay: 0 }, id);
  }

  assert.deepEqual(calls.switches, [
    {
      sessionID: "session-1",
      model: { providerID: "opencode-go", id: "deepseek-flash-latest" },
    },
  ]);
});

test("retry hook: a failed catalog read keeps the chain usable", async () => {
  const { hooks, calls, ctx } = runtime();
  ctx.model.list = async () => {
    calls.list++;
    throw new Error("catalog offline");
  };
  await plugin.setup(ctx);

  const failed = quota(ASTRA);
  await hooks.retry(failed);
  assert.deepEqual(failed.decision, { retry: true, delay: 0 });
  assert.deepEqual(calls.switches, []);
});
