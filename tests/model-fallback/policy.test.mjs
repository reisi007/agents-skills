import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CooldownStore,
  cooldownMsFor,
  expandChain,
  formatModelRef,
  isQuotaFailure,
  modelKey,
  parseModelRef,
  pickFallback,
  planResolve,
  planRetry,
} from "../../.agents/plugins/model-fallback/policy.mjs";

const CHAINS = {
  "openai/astra": ["openai/sol", "openai/terra", "go/one"],
  "openai/sol": ["openai/astra", "openai/terra", "go/one"],
  "openai/terra": ["openai/astra", "openai/sol", "go/one"],
  "go/one": ["free/two"],
  "free/two": [],
};

test("parseModelRef/formatModelRef/modelKey: round-trips, variants, malformed", () => {
  assert.deepEqual(parseModelRef("openai/gpt-6"), {
    providerID: "openai",
    id: "gpt-6",
  });
  assert.deepEqual(parseModelRef("openai/gpt-6#high"), {
    providerID: "openai",
    id: "gpt-6",
    variant: "high",
  });
  assert.equal(formatModelRef({ providerID: "openai", id: "gpt-6" }), "openai/gpt-6");
  assert.equal(
    formatModelRef({ providerID: "openai", id: "gpt-6", variant: "high" }),
    "openai/gpt-6#high",
  );
  assert.equal(
    formatModelRef(parseModelRef("go/worker#low")),
    "go/worker#low",
  );
  assert.equal(modelKey("go/worker#low"), "go/worker");
  assert.equal(modelKey({ providerID: "go", id: "worker", variant: "low" }), "go/worker");
  assert.equal(modelKey("not a ref"), undefined);
  assert.equal(modelKey({}), undefined);

  for (const bad of [
    "",
    "a",
    "/x",
    "a/",
    "provider#x/model",
    "a/b#",
    "a/b#c#d",
    "a/b/c#d#e",
  ]) {
    assert.equal(parseModelRef(bad), undefined, `parseModelRef(${JSON.stringify(bad)})`);
    assert.equal(modelKey(bad), undefined);
    assert.equal(formatModelRef(bad), undefined);
  }
  assert.equal(parseModelRef(undefined), undefined);
  assert.equal(formatModelRef(null), undefined);
  // Nothing is trimmed: a space is a real character.
  assert.deepEqual(parseModelRef(" a/b"), { providerID: " a", id: "b" });
  assert.deepEqual(parseModelRef("a/ b"), { providerID: "a", id: " b" });
  // The id may contain `/`; the single `#` starts the variant.
  assert.deepEqual(parseModelRef("a/b/c#d"), {
    providerID: "a",
    id: "b/c",
    variant: "d",
  });
});

test("expandChain: order, nested chains in place, dedupe, cycles, root, malformed", () => {
  assert.deepEqual(expandChain(CHAINS, "openai/astra"), [
    "openai/sol",
    "openai/terra",
    "go/one",
    "free/two",
  ]);
  // A nested chain key stays a candidate and its own chain follows it in place.
  assert.deepEqual(
    expandChain(
      { "a/root": ["a/one", "a/three"], "a/one": ["a/two"] },
      "a/root",
    ),
    ["a/one", "a/two", "a/three"],
  );
  // Duplicates collapse; the root never becomes its own fallback.
  assert.deepEqual(
    expandChain({ "a/root": ["a/x", "a/x", "a/root", "a/y"] }, "a/root"),
    ["a/x", "a/y"],
  );
  // A cycle is cut through the shared seen set.
  assert.deepEqual(
    expandChain({ "a/x": ["b/y"], "b/y": ["a/x", "c/z"] }, "a/x"),
    ["b/y", "c/z"],
  );
  // Malformed entries are skipped, valid ones keep their order.
  assert.deepEqual(
    expandChain({ "a/root": ["", "a", "/x", "a/", "a/ok"] }, "a/root"),
    ["a/ok"],
  );
  // Unknown root and missing chains yield nothing.
  assert.deepEqual(expandChain(CHAINS, "a/missing"), []);
  assert.deepEqual(expandChain({}, "a/x"), []);
});

test("isQuotaFailure: the five shipped types only", () => {
  const types = [
    "provider.quota",
    "provider.free-limit",
    "provider.go-limit",
    "provider.budget-limit",
    "provider.model-budget-limit",
  ];
  for (const type of types) assert.equal(isQuotaFailure({ type }, types), true, type);
  assert.equal(isQuotaFailure({ type: "provider.rate-limit" }, types), false);
  assert.equal(isQuotaFailure({ type: "provider.auth" }, types), false);
  assert.equal(isQuotaFailure(undefined, types), false);
  assert.equal(isQuotaFailure({}, types), false);
  assert.equal(isQuotaFailure({ type: "provider.quota" }, undefined), false);
});

test("cooldownMsFor: retryAfterMs wins, invalid falls back, min/max clamp", () => {
  const config = { cooldownMs: 900_000, minCooldownMs: 60_000, maxCooldownMs: 86_400_000 };
  assert.equal(cooldownMsFor({ retryAfterMs: 120_000 }, config), 120_000);
  assert.equal(cooldownMsFor({ retryAfterMs: Number.NaN }, config), 900_000);
  assert.equal(cooldownMsFor({ retryAfterMs: -5 }, config), 900_000);
  assert.equal(cooldownMsFor({}, config), 900_000);
  assert.equal(cooldownMsFor({ retryAfterMs: 1_000 }, config), 60_000);
  assert.equal(cooldownMsFor({ retryAfterMs: 10 ** 12 }, config), 86_400_000);
  assert.equal(cooldownMsFor({ retryAfterMs: 0 }, config), 60_000);
  // Defaults mirror config.json when the config omits or breaks the fields.
  assert.equal(cooldownMsFor({}, {}), 900_000);
  assert.equal(cooldownMsFor({}, { cooldownMs: Number.NaN }), 900_000);
  assert.equal(cooldownMsFor({}, { cooldownMs: -1 }), 900_000);
  assert.equal(cooldownMsFor({ retryAfterMs: 1 }, { minCooldownMs: undefined }), 60_000);
});

test("CooldownStore: fake clock, expiry pruning, keys, clear", () => {
  let now = 1_000;
  const store = new CooldownStore(() => now);
  assert.equal(store.isCooling("a/b"), false);
  store.mark("a/b", 500);
  store.mark("c/d", 2_000);
  assert.equal(store.isCooling("a/b"), true);
  assert.deepEqual([...store.keys()].sort(), ["a/b", "c/d"]);
  now = 1_500; // expiry is exclusive: 1500 <= 1500 is expired
  assert.equal(store.isCooling("a/b"), false);
  assert.deepEqual([...store.keys()], ["c/d"]);
  now = 3_000;
  assert.deepEqual([...store.keys()], []);
  store.mark("e/f", 100);
  store.mark("e/f", -1); // invalid duration keeps the earlier entry
  store.mark("e/f", Number.NaN);
  assert.deepEqual([...store.keys()], ["e/f"]);
  store.clear();
  assert.deepEqual([...store.keys()], []);
});

test("pickFallback: cooling, availability and provider filters", () => {
  const chain = ["go/one", "openai/sol", "openai/terra"];
  assert.deepEqual(pickFallback(chain), { providerID: "go", id: "one" });
  assert.deepEqual(pickFallback(chain, { providerID: "openai" }), {
    providerID: "openai",
    id: "sol",
  });
  assert.deepEqual(
    pickFallback(chain, { cooling: new Set(["go/one"]), providerID: "openai" }),
    { providerID: "openai", id: "sol" },
  );
  assert.deepEqual(
    pickFallback(chain, { available: new Set(["go/one", "openai/terra"]) }),
    { providerID: "go", id: "one" },
  );
  assert.equal(
    pickFallback(chain, {
      cooling: new Set(["go/one"]),
      available: new Set(["go/one"]),
      providerID: "openai",
    }),
    undefined,
  );
  assert.equal(pickFallback([]), undefined);
});

test("planResolve: only a cooling configured root, never cross-provider", () => {
  const selected = { providerID: "openai", id: "astra" };
  assert.equal(planResolve({ chains: CHAINS, selected }), undefined);
  assert.equal(
    planResolve({ chains: CHAINS, selected, cooling: new Set(["other/x"]) }),
    undefined,
  );
  // Cross-provider entries are skipped even when they come first.
  const crossFirst = {
    "openai/astra": ["go/one", "openai/sol", "openai/terra"],
  };
  assert.deepEqual(
    planResolve({
      chains: crossFirst,
      selected,
      cooling: new Set(["openai/astra"]),
    }),
    { providerID: "openai", id: "sol" },
  );
  // A configured variant is carried into the per-request resolve target.
  assert.deepEqual(
    planResolve({
      chains: { "openai/astra": ["openai/sol#high"] },
      selected,
      cooling: new Set(["openai/astra"]),
    }),
    { providerID: "openai", id: "sol", variant: "high" },
  );
  // Unavailable candidates are skipped.
  assert.deepEqual(
    planResolve({
      chains: CHAINS,
      selected,
      cooling: new Set(["openai/astra"]),
      available: new Set(["openai/astra", "openai/terra", "go/one"]),
    }),
    { providerID: "openai", id: "terra" },
  );
  // No usable same-provider candidate -> undefined.
  assert.equal(
    planResolve({
      chains: CHAINS,
      selected,
      cooling: new Set(["openai/astra", "openai/sol", "openai/terra"]),
    }),
    undefined,
  );
  // Selected model without a chain -> undefined even while cooling.
  assert.equal(
    planResolve({
      chains: CHAINS,
      selected: { providerID: "openai", id: "unknown" },
      cooling: new Set(["openai/unknown"]),
    }),
    undefined,
  );
});

test("planRetry: mark, next candidate, switch only on a cross-provider pick", () => {
  const selected = { providerID: "openai", id: "astra" };
  const attempted = { providerID: "openai", id: "astra" };
  assert.deepEqual(
    planRetry({ chains: CHAINS, selected, attempted }),
    {
      mark: "openai/astra",
      next: { providerID: "openai", id: "sol" },
      switchSession: false,
    },
  );
  // First cross-provider candidate -> session switch.
  const crossFirst = { "openai/astra": ["go/one", "openai/sol"] };
  assert.deepEqual(
    planRetry({ chains: crossFirst, selected, attempted }),
    {
      mark: "openai/astra",
      next: { providerID: "go", id: "one" },
      switchSession: true,
    },
  );
  // The session selection's chain wins over the attempted model's chain; the
  // selection is cooling (that is why the request was routed to the attempt),
  // so its resolve hook routes again and no session switch is needed.
  const split = {
    "openai/astra": ["openai/luna"],
    "openai/sol": ["openai/terra"],
  };
  assert.deepEqual(
    planRetry({
      chains: split,
      selected: { providerID: "openai", id: "sol" },
      attempted,
      cooling: new Set(["openai/sol"]),
    }),
    {
      mark: "openai/astra",
      next: { providerID: "openai", id: "terra" },
      switchSession: false,
    },
  );
  // Cooling candidates are skipped, including the just-failed key.
  assert.deepEqual(
    planRetry({
      chains: CHAINS,
      selected,
      attempted,
      cooling: new Set(["openai/astra", "openai/sol"]),
    }),
    {
      mark: "openai/astra",
      next: { providerID: "openai", id: "terra" },
      switchSession: false,
    },
  );
  // Unavailable candidates are skipped.
  assert.deepEqual(
    planRetry({
      chains: CHAINS,
      selected,
      attempted,
      available: new Set(["openai/astra", "openai/terra"]),
    }),
    {
      mark: "openai/astra",
      next: { providerID: "openai", id: "terra" },
      switchSession: false,
    },
  );
});

test("planRetry: no chain, exhausted chain and unparseable attempt", () => {
  const selected = { providerID: "openai", id: "astra" };
  const attempted = { providerID: "openai", id: "astra" };
  const noChain = planRetry({ chains: {}, selected, attempted });
  assert.deepEqual(noChain, { mark: "openai/astra", switchSession: false });
  assert.equal(Object.hasOwn(noChain, "next"), false);

  const exhausted = planRetry({
    chains: { "openai/astra": ["openai/sol"] },
    selected,
    attempted,
    cooling: new Set(["openai/sol"]),
  });
  assert.deepEqual(exhausted, { mark: "openai/astra", switchSession: false });

  assert.equal(planRetry({ chains: CHAINS, selected, attempted: "bad" }), undefined);
  // The attempted key is excluded defensively even when the caller did not
  // mark it cooling and it appears in its own chain.
  assert.deepEqual(
    planRetry({
      chains: { "a/x": ["a/x", "a/y"] },
      selected: { providerID: "a", id: "x" },
      attempted: { providerID: "a", id: "x" },
    }),
    {
      mark: "a/x",
      next: { providerID: "a", id: "y" },
      switchSession: false,
    },
  );
  // A same-provider pick whose selection is not a cooling chain root cannot be
  // routed by the resolve hook, so the retry switches the session instead.
  assert.deepEqual(
    planRetry({
      chains: { "a/x": ["a/y"] },
      selected: { providerID: "a", id: "unrelated" },
      attempted: { providerID: "a", id: "x" },
    }),
    {
      mark: "a/x",
      next: { providerID: "a", id: "y" },
      switchSession: true,
    },
  );
});
