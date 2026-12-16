import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  WORKER_ALIAS,
  WORKER_CAPPED_ALIAS,
  WORKER_ALIAS_NAME,
  WORKER_CAPPED_ALIAS_NAME,
  WORKER_VARIANT_IDS,
  aliasesForTarget,
  applyWorkerAliases,
  createWorkerRuntime,
  defaultEffortForSlot,
  isPeakSafe,
  nextTransition,
  nextUtcMidnight,
  parsePeakRules,
  parseTarget,
  resolveSchedule,
  scheduleFromConfig,
  workerAliases,
  workerSlotForTarget,
  workerTarget,
  workerVariantsForSlot,
} from "../../.agents/plugins/model-allowlist/policy.mjs";

// The plugin's only OpenCode import is stubbed: this exercises the real
// index.ts wiring offline without requiring a running OpenCode runtime.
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

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PLUGIN_DIR = join(ROOT, ".agents", "plugins", "model-allowlist");
const CONFIG = JSON.parse(
  readFileSync(join(PLUGIN_DIR, "config.json"), "utf8"),
);
const WORKER = CONFIG.worker;

// UTC instants. Jan 5 2026 is a Monday, Jan 10 a Saturday.
const utc = (day, hour, minute = 0, second = 0) =>
  new Date(Date.UTC(2026, 0, day, hour, minute, second));

// Synthetic runtime data with a non-product key. The map is generic: any
// normalized target ID can select any entry, including the override key.
const TARGET = "synthetic/acme-v9-flash";
const PEAK_TARGET = "synthetic/nova-2-turbo";
const RUNTIME = {
  peakRules: {
    acmev9flash: {
      timezone: "UTC",
      peak: { days: [1, 2, 3, 4, 5], windowsUtc: [[1, 4], [6, 10]] },
      offPeak: { days: [0, 6], allDay: true },
    },
    alternate: {
      timezone: "UTC",
      peak: { days: [0, 6], windowsUtc: [[9, 12]] },
      offPeak: { days: [1, 2, 3, 4, 5], allDay: true },
    },
  },
};
const SCHEDULE = parsePeakRules(RUNTIME, TARGET, undefined, 15);

const configFor = (overrides = {}) => ({
  worker: {
    ...WORKER,
    targets: { offPeak: TARGET, peak: PEAK_TARGET },
    schedule: undefined,
    ruleKey: undefined,
    ...overrides,
  },
});
const NO_RULE_CONFIG = configFor();
const FALLBACK_CONFIG = configFor({
  schedule: {
    timezone: "UTC",
    days: [1, 2, 3, 4, 5],
    windowsUtc: [[2, 3]],
    minutesBefore: 10,
  },
});

// Editor double mirroring core's provider editor: models.update creates a
// model with Model.Info.default when missing, mutates a draft, then resets
// id/providerID. It never removes anything.
function fakeProviderEditor(models, providerID = "synthetic") {
  const updates = [];
  const removals = [];
  const map = new Map(models.map((model) => [model.id, model]));
  return {
    updates,
    removals,
    list() {
      return [
        { provider: { id: providerID }, models: map },
        { provider: { id: "openai" }, models: new Map() },
      ];
    },
    models: {
      update(providerID, modelID, mutate) {
        const current = map.get(modelID);
        const draft = current ? structuredClone(current) : { providerID };
        mutate(draft);
        draft.id = modelID;
        draft.providerID = providerID;
        map.set(modelID, draft);
        updates.push(`${providerID}/${modelID}`);
      },
      remove(...args) {
        removals.push(args);
      },
    },
    get: (modelID) => map.get(modelID),
  };
}

const CATALOG = [
  {
    id: "acme-v9-flash",
    name: "Acme v9 Flash",
    providerID: "synthetic",
    modelID: "acme-v9-flash",
    limit: { context: 1000000, input: 384000 },
    cost: { input: 0.5 },
    capabilities: { reasoning: true },
  },
  {
    id: "nova-2-turbo",
    name: "Nova 2 Turbo",
    providerID: "synthetic",
    modelID: "nova-2-turbo",
    limit: { context: 1048576 },
    cost: { input: 1 },
    capabilities: { reasoning: true },
  },
];

test("config.json ships targets, cap, buffer, rules URL and ruleKey but no fallback schedule", () => {
  assert.deepEqual(Object.keys(CONFIG), ["policies", "worker", "familyAliases"]);
  assert.equal(WORKER.timezone, "UTC");
  assert.equal(WORKER.minutesBefore, 15);
  assert.ok(!Object.hasOwn(WORKER, "pollMs"));
  assert.equal(WORKER.rulesUrl, "https://ocgo-pricing.all-the.rest/data/latest.json");
  assert.deepEqual(WORKER.targets, {
    offPeak: "opencode-go/deepseek-v4.1-flash",
    peak: "opencode-go/hy4-flash",
  });
  assert.equal(WORKER.ruleKey, "deepseekv4.1flash1214");
  assert.deepEqual(WORKER.limit, { context: 300000 });
  assert.ok(!Object.hasOwn(WORKER, "peakDaysUtc"));
  assert.ok(!Object.hasOwn(WORKER, "windowsUtc"));
  assert.ok(!WORKER.schedule || Object.keys(WORKER.schedule).length === 0);
  assert.equal(scheduleFromConfig(WORKER), undefined);
  assert.equal(resolveSchedule(undefined, WORKER), undefined);
  for (const target of Object.values(WORKER.targets))
    assert.ok(!parseTarget(target).modelID.endsWith("-free"), target);
});

test("shipped ruleKey resolves the tracker-style peak rule to deepseek off-peak / hy4 peak", () => {
  // Tracker-style document keyed by the shipped ruleKey (the normalized
  // off-peak ID alone would be `deepseekv4.1flash`, without the `1214`
  // release stamp the tracker carries).
  const runtime = {
    peakRules: {
      "deepseekv4.1flash1214": {
        timezone: "UTC",
        peak: { days: [1, 2, 3, 4, 5], windowsUtc: [[1, 4]] },
        offPeak: { days: [0, 6], allDay: true },
      },
    },
  };
  const schedule = resolveSchedule(runtime, WORKER);
  assert.deepEqual(schedule, {
    timezone: "UTC",
    days: [1, 2, 3, 4, 5],
    windows: [[60, 240]],
    minutesBefore: 15,
  });
  // The override key is what selects the rule: without it there is no match.
  assert.equal(parsePeakRules(runtime, WORKER.targets.offPeak, undefined, 15), undefined);
  assert.deepEqual(
    parsePeakRules(runtime, WORKER.targets.offPeak, WORKER.ruleKey, WORKER.minutesBefore),
    schedule,
  );
  // Monday 2026-01-05 02:00 UTC is inside the peak window (with the 15-minute
  // buffer); Saturday 2026-01-10 02:00 UTC is off-peak.
  assert.equal(workerTarget(utc(5, 2, 0), WORKER, schedule), "opencode-go/hy4-flash");
  assert.equal(workerTarget(utc(10, 2, 0), WORKER, schedule), "opencode-go/deepseek-v4.1-flash");
  // No schedule at all keeps the off-peak target.
  assert.equal(workerTarget(utc(5, 2, 0), WORKER, undefined), WORKER.targets.offPeak);
});

test("parsePeakRules reads a generic peakRules map by normalized target ID", () => {
  assert.deepEqual(SCHEDULE, {
    timezone: "UTC",
    days: [1, 2, 3, 4, 5],
    windows: [[60, 240], [360, 600]],
    minutesBefore: 15,
  });
  // No product key is hardcoded: any target mapping to any rule works.
  assert.deepEqual(parsePeakRules(RUNTIME, "vendor/ACME--v9-flash", undefined, 15), SCHEDULE);
  assert.deepEqual(parsePeakRules(RUNTIME, TARGET, "alternate", 0), {
    timezone: "UTC",
    days: [0, 6],
    windows: [[540, 720]],
    minutesBefore: 0,
  });
  assert.equal(parsePeakRules(RUNTIME, TARGET, undefined).minutesBefore, 0); // no buffer by default
  assert.equal(parsePeakRules(RUNTIME, "synthetic/no-such-model", undefined, 15), undefined);
  assert.equal(parsePeakRules({}, TARGET, undefined, 15), undefined);
  assert.equal(parsePeakRules({ peakRules: {} }, TARGET, undefined, 15), undefined);
  assert.equal(
    parsePeakRules(
      { peakRules: { acmev9flash: { timezone: "Europe/Vienna", peak: RUNTIME.peakRules.acmev9flash.peak } } },
      TARGET,
      undefined,
      15,
    ),
    undefined,
  );
  assert.equal(
    parsePeakRules(
      { peakRules: { acmev9flash: { timezone: "UTC", peak: { days: [1], windowsUtc: [[25, 26]] } } } },
      TARGET,
      undefined,
      15,
    ),
    undefined,
  );
  // `[start, end)` allows end == 24 (full final hour) and rejects empty or
  // inverted pairs.
  assert.deepEqual(
    parsePeakRules(
      { peakRules: { acmev9flash: { timezone: "UTC", peak: { days: [1], windowsUtc: [[23, 24]] } } } },
      TARGET,
      undefined,
      0,
    ),
    { timezone: "UTC", days: [1], windows: [[1380, 1440]], minutesBefore: 0 },
  );
  for (const invalid of [[[4, 4]], [[5, 4]]]) {
    assert.equal(
      parsePeakRules(
        { peakRules: { acmev9flash: { timezone: "UTC", peak: { days: [1], windowsUtc: invalid } } } },
        TARGET,
        undefined,
        0,
      ),
      undefined,
      `rejects ${JSON.stringify(invalid[0])}`,
    );
  }
});

test("scheduleFromConfig is an optional fallback, absent in the shipped config", () => {
  assert.equal(scheduleFromConfig(WORKER), undefined);
  assert.equal(scheduleFromConfig(configFor().worker), undefined);
  assert.deepEqual(scheduleFromConfig(FALLBACK_CONFIG.worker), {
    timezone: "UTC",
    days: [1, 2, 3, 4, 5],
    windows: [[120, 180]],
    minutesBefore: 10,
  });
  assert.equal(scheduleFromConfig(configFor({ schedule: { timezone: "UTC" } }).worker), undefined);
});

test("resolveSchedule prefers runtime data, then config fallback, then nothing", () => {
  assert.deepEqual(resolveSchedule(RUNTIME, FALLBACK_CONFIG.worker), SCHEDULE);
  assert.equal(resolveSchedule({ peakRules: {} }, NO_RULE_CONFIG.worker), undefined);
  assert.equal(resolveSchedule(undefined, NO_RULE_CONFIG.worker), undefined);
  assert.deepEqual(
    resolveSchedule({ peakRules: {} }, FALLBACK_CONFIG.worker),
    scheduleFromConfig(FALLBACK_CONFIG.worker),
  );
});

test("isPeakSafe: exclusive window end, leading buffer and exact boundaries", () => {
  const cases = [
    [utc(5, 0, 44), false, "Mon 00:44 before buffer"],
    [utc(5, 0, 44, 59), false, "Mon 00:44:59 before buffer"],
    [utc(5, 0, 45), true, "Mon 00:45 buffer starts"],
    [utc(5, 1, 0), true, "Mon 01:00 window starts"],
    [utc(5, 3, 59), true, "Mon 03:59 inside window"],
    [utc(5, 4, 0), false, "Mon 04:00 window end is exclusive"],
    [utc(5, 4, 59), false, "Mon 04:59 off-peak"],
    [utc(5, 5, 0), false, "Mon 05:00 off-peak"],
    [utc(5, 5, 44), false, "Mon 05:44 before second buffer"],
    [utc(5, 5, 45), true, "Mon 05:45 second buffer"],
    [utc(5, 9, 59), true, "Mon 09:59 last peak minute"],
    [utc(5, 10, 0), false, "Mon 10:00 window end is exclusive"],
    [utc(5, 10, 59), false, "Mon 10:59 off-peak"],
    [utc(5, 11, 0), false, "Mon 11:00 off-peak"],
    [utc(9, 2, 0), true, "Fri 02:00"],
    [utc(10, 2, 0), false, "Sat 02:00 weekend"],
    [utc(11, 8, 0), false, "Sun 08:00 weekend"],
    [utc(11, 23, 59), false, "Sun 23:59 weekend"],
  ];
  for (const [date, expected, label] of cases)
    assert.equal(isPeakSafe(date, SCHEDULE), expected, label);
  assert.equal(isPeakSafe(utc(5, 2, 0), undefined), false);
});

test("isPeakSafe: a midnight window's buffer is clamped, never wraps into the previous day", () => {
  const midnight = {
    timezone: "UTC",
    days: [0, 1], // Sunday and Monday, so the wrap target is an allowed day
    windows: [[0, 60]], // minute range 00:00-00:59 (a direct minute range, not hour pairs)
    minutesBefore: 30,
  };
  assert.equal(isPeakSafe(utc(5, 0, 0), midnight), true, "Mon 00:00 is inside the window");
  assert.equal(isPeakSafe(utc(5, 0, 59), midnight), true, "Mon 00:59 last window minute");
  assert.equal(isPeakSafe(utc(5, 1, 0), midnight), false, "Mon 01:00 window ends");
  assert.equal(isPeakSafe(utc(4, 23, 30), midnight), false, "no wrap to Sun 23:30");
  assert.equal(isPeakSafe(utc(4, 23, 59), midnight), false, "no wrap to Sun 23:59");
});

test("isPeakSafe: exhaustive UTC minute sweep over one week", () => {
  // Independent reference: weekdays, peak hours 01:00-03:59 and 06:00-09:59
  // (end exclusive), plus the 15 minutes before each window. Hard-coded rather
  // than calling the helper.
  for (let day = 5; day <= 11; day++) {
    for (let hour = 0; hour < 24; hour++) {
      for (let minute = 0; minute < 60; minute++) {
        const absolute = hour * 60 + minute;
        const weekday = day <= 9;
        const expected =
          weekday &&
          ((absolute >= 45 && absolute < 240) ||
            (absolute >= 345 && absolute < 600));
        assert.equal(
          isPeakSafe(utc(day, hour, minute), SCHEDULE),
          expected,
          `2026-01-${day} ${hour}:${minute} UTC`,
        );
      }
    }
  }
});

test("nextTransition wakes at the next rule-derived boundary, strictly after now", () => {
  // Monday 2026-01-05; SCHEDULE = weekdays [00:45,04:00) and [05:45,10:00).
  assert.deepEqual(nextTransition(utc(5, 0, 0), SCHEDULE), utc(5, 0, 45));
  assert.deepEqual(nextTransition(utc(5, 0, 44, 59), SCHEDULE), utc(5, 0, 45));
  // 01:00 is a window start but the buffer already made it peak: no change.
  assert.deepEqual(nextTransition(utc(5, 0, 45), SCHEDULE), utc(5, 4, 0));
  assert.deepEqual(nextTransition(utc(5, 2, 0), SCHEDULE), utc(5, 4, 0));
  // The end is exclusive: 04:00, not 03:59, is the next transition.
  assert.deepEqual(nextTransition(utc(5, 3, 59), SCHEDULE), utc(5, 4, 0));
  assert.deepEqual(nextTransition(utc(5, 4, 0), SCHEDULE), utc(5, 5, 45));
  assert.deepEqual(nextTransition(utc(5, 5, 0), SCHEDULE), utc(5, 5, 45));
  assert.deepEqual(nextTransition(utc(5, 9, 59), SCHEDULE), utc(5, 10, 0));
  assert.deepEqual(nextTransition(utc(5, 10, 0), SCHEDULE), utc(6, 0, 45));
});

test("nextTransition jumps Friday to Monday and handles an exclusive end at 24:00", () => {
  assert.deepEqual(nextTransition(utc(9, 10, 0), SCHEDULE), utc(12, 0, 45));
  assert.deepEqual(nextTransition(utc(10, 8, 0), SCHEDULE), utc(12, 0, 45));
  const endOfDay = { timezone: "UTC", days: [1], windows: [[1380, 1440]], minutesBefore: 0 };
  assert.deepEqual(nextTransition(utc(5, 23, 0), endOfDay), utc(6, 0, 0));
  assert.deepEqual(nextTransition(utc(6, 0, 0), endOfDay), utc(12, 23, 0));
  assert.equal(isPeakSafe(utc(6, 0, 0), endOfDay), false);
});

test("nextTransition refreshes daily when nothing can change, undefined without a schedule", () => {
  const never = { timezone: "UTC", days: [], windows: [[60, 240]], minutesBefore: 15 };
  const allDay = { timezone: "UTC", days: [0, 1, 2, 3, 4, 5, 6], windows: [[0, 24]], minutesBefore: 0 };
  assert.deepEqual(nextTransition(utc(5, 2, 0), never), utc(6, 0, 0));
  assert.deepEqual(nextTransition(utc(5, 12, 34), allDay), utc(6, 0, 0));
  assert.deepEqual(nextUtcMidnight(utc(5, 12, 34)), utc(6, 0, 0));
  assert.equal(nextTransition(utc(5, 2, 0), undefined), undefined);
  assert.equal(nextTransition(utc(5, 2, 0), null), undefined);
  assert.equal(nextTransition(utc(5, 2, 0), { days: [1], windows: [] }), undefined);
  assert.equal(nextTransition(utc(5, 2, 0), { days: [1], windows: [[300, 240]] }), undefined);
  assert.equal(nextTransition(utc(5, 2, 0), { days: [1], windows: [[240, 240]] }), undefined);
});

test("workerTarget switches only with a schedule; no rule means one stable target", () => {
  const dates = [utc(5, 0, 44), utc(5, 0, 45), utc(5, 2, 0), utc(10, 8, 0)];
  for (const date of dates) {
    assert.equal(workerTarget(date, NO_RULE_CONFIG.worker, undefined), TARGET);
    assert.equal(
      workerTarget(
        date,
        NO_RULE_CONFIG.worker,
        resolveSchedule({ peakRules: {} }, NO_RULE_CONFIG.worker),
      ),
      TARGET,
    );
  }
  assert.equal(workerTarget(utc(5, 0, 44), NO_RULE_CONFIG.worker, SCHEDULE), TARGET);
  assert.equal(workerTarget(utc(5, 0, 45), NO_RULE_CONFIG.worker, SCHEDULE), PEAK_TARGET);
  assert.equal(workerTarget(utc(5, 11, 0), NO_RULE_CONFIG.worker, SCHEDULE), TARGET);
  assert.equal(workerTarget(utc(10, 8, 0), NO_RULE_CONFIG.worker, SCHEDULE), TARGET);
  const fallback = resolveSchedule({ peakRules: {} }, FALLBACK_CONFIG.worker);
  assert.equal(workerTarget(utc(6, 2, 15), FALLBACK_CONFIG.worker, fallback), PEAK_TARGET);
  assert.equal(workerTarget(utc(6, 4, 0), FALLBACK_CONFIG.worker, fallback), TARGET);
});

test("free models are refused in both target slots", () => {
  const freePeak = configFor({
    targets: { offPeak: TARGET, peak: "synthetic/nova-2-turbo-free" },
  });
  const freeOffPeak = configFor({
    targets: { offPeak: "synthetic/acme-v9-flash-free", peak: PEAK_TARGET },
  });
  assert.throws(
    () => workerTarget(utc(5, 2, 0), freePeak.worker, SCHEDULE),
    /must never forward to a free model/,
  );
  assert.throws(
    () => workerTarget(utc(10, 2, 0), freeOffPeak.worker, SCHEDULE),
    /must never forward to a free model/,
  );
  assert.throws(
    () => aliasesForTarget(NO_RULE_CONFIG, "synthetic/acme-v9-flash-free"),
    /must never forward to a free model/,
  );
  assert.throws(
    () => applyWorkerAliases(fakeProviderEditor(CATALOG), NO_RULE_CONFIG, "synthetic/acme-v9-flash-free"),
    /must never forward to a free model/,
  );
});

test("both aliases forward to one model; only worker-300k has the cap", () => {
  for (const date of [utc(5, 0, 0), utc(5, 2, 0), utc(10, 8, 0)]) {
    const aliases = workerAliases(NO_RULE_CONFIG, date, SCHEDULE);
    assert.deepEqual(aliases.map((a) => a.aliasID), [WORKER_ALIAS, WORKER_CAPPED_ALIAS]);
    assert.equal(aliases[0].providerID, aliases[1].providerID);
    assert.equal(aliases[0].modelID, aliases[1].modelID);
    assert.equal(
      aliases[0].modelID,
      parseTarget(workerTarget(date, NO_RULE_CONFIG.worker, SCHEDULE)).modelID,
    );
    assert.equal(aliases[0].limit, undefined);
    assert.deepEqual(aliases[1].limit, { context: 300000 });
  }
  const noSchedule = workerAliases(NO_RULE_CONFIG, utc(5, 2, 0));
  assert.equal(noSchedule[0].modelID, "acme-v9-flash");
  assert.equal(noSchedule[1].modelID, "acme-v9-flash");
});

test("applyWorkerAliases replays both aliases after a target change", () => {
  const editor = fakeProviderEditor(CATALOG);
  applyWorkerAliases(editor, NO_RULE_CONFIG, TARGET);
  assert.deepEqual(editor.updates, [
    "synthetic/worker",
    "synthetic/worker-300k",
  ]);
  for (const alias of [WORKER_ALIAS, WORKER_CAPPED_ALIAS]) {
    const draft = editor.get(alias);
    assert.equal(draft.id, alias);
    assert.equal(draft.providerID, "synthetic");
    assert.equal(draft.modelID, "acme-v9-flash");
    assert.deepEqual(draft.cost, { input: 0.5 });
    assert.deepEqual(draft.capabilities, { reasoning: true });
  }
  assert.equal(editor.get(WORKER_ALIAS).name, WORKER_ALIAS_NAME);
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).name, WORKER_CAPPED_ALIAS_NAME);
  assert.notEqual(editor.get(WORKER_ALIAS).name, CATALOG[0].name);
  assert.notEqual(editor.get(WORKER_CAPPED_ALIAS).name, CATALOG[0].name);
  assert.equal(editor.get(WORKER_ALIAS).limit.context, 1000000);
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).limit.context, 300000);
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).limit.input, 384000);

  applyWorkerAliases(editor, NO_RULE_CONFIG, PEAK_TARGET);
  for (const alias of [WORKER_ALIAS, WORKER_CAPPED_ALIAS]) {
    assert.equal(editor.get(alias).modelID, "nova-2-turbo");
    assert.equal(editor.get(alias).id, alias);
  }
  assert.equal(editor.get(WORKER_ALIAS).name, WORKER_ALIAS_NAME);
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).name, WORKER_CAPPED_ALIAS_NAME);
  assert.notEqual(editor.get(WORKER_ALIAS).name, CATALOG[1].name);
  assert.notEqual(editor.get(WORKER_CAPPED_ALIAS).name, CATALOG[1].name);
  assert.equal(editor.get(WORKER_ALIAS).limit.context, 1048576);
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).limit.context, 300000);

  applyWorkerAliases(editor, NO_RULE_CONFIG, TARGET);
  for (const alias of [WORKER_ALIAS, WORKER_CAPPED_ALIAS]) {
    assert.equal(editor.get(alias).modelID, "acme-v9-flash");
    assert.equal(editor.get(alias).name, WORKER_ALIAS === alias ? WORKER_ALIAS_NAME : WORKER_CAPPED_ALIAS_NAME);
  }
  assert.deepEqual(editor.removals, []);
});

test("applyWorkerAliases keeps both aliases enabled when the target is hidden", () => {
  const hiddenCatalog = [{ ...CATALOG[0], enabled: false }, CATALOG[1]];
  const editor = fakeProviderEditor(hiddenCatalog);
  applyWorkerAliases(editor, NO_RULE_CONFIG, TARGET);
  for (const alias of [WORKER_ALIAS, WORKER_CAPPED_ALIAS]) {
    const draft = editor.get(alias);
    assert.equal(draft.enabled, true, alias);
    assert.equal(draft.modelID, "acme-v9-flash", alias);
    assert.equal(draft.id, alias);
  }
  assert.equal(editor.get(WORKER_ALIAS).limit.context, 1000000);
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).limit.context, 300000);
  assert.deepEqual(editor.get(WORKER_ALIAS).capabilities, { reasoning: true });
});

test("applyWorkerAliases resolves an alias target one hop to inherit real metadata", () => {
  const editor = fakeProviderEditor(CATALOG);
  editor.models.update("synthetic", "capped-alias", (draft) => {
    Object.assign(draft, structuredClone(CATALOG[0]));
    draft.id = "capped-alias";
    draft.modelID = "acme-v9-flash";
    draft.limit = { context: 300000 };
    draft.cost = { input: 9 };
  });
  applyWorkerAliases(editor, NO_RULE_CONFIG, "synthetic/capped-alias");
  for (const alias of [WORKER_ALIAS, WORKER_CAPPED_ALIAS]) {
    const draft = editor.get(alias);
    assert.equal(draft.modelID, "acme-v9-flash");
    assert.deepEqual(draft.cost, { input: 0.5 }, "inherits catalog base, not the alias row");
    assert.deepEqual(draft.capabilities, { reasoning: true });
  }
});

test("slot and variant helpers build the stable list from the config map", () => {
  assert.equal(workerSlotForTarget(TARGET, NO_RULE_CONFIG.worker), "offPeak");
  assert.equal(workerSlotForTarget(PEAK_TARGET, NO_RULE_CONFIG.worker), "peak");
  assert.equal(workerSlotForTarget("synthetic/other", NO_RULE_CONFIG.worker), "offPeak");
  assert.deepEqual(WORKER_VARIANT_IDS, ["low", "medium", "high"]);
  assert.deepEqual(
    workerVariantsForSlot(NO_RULE_CONFIG.worker, "offPeak").map((v) => [v.id, v.settings.reasoningEffort]),
    [["low", "low"], ["medium", "high"], ["high", "max"]],
  );
  assert.deepEqual(
    workerVariantsForSlot(NO_RULE_CONFIG.worker, "peak").map((v) => [v.id, v.settings.reasoningEffort]),
    [["low", "none"], ["medium", "high"], ["high", "high"]],
  );
  assert.equal(defaultEffortForSlot(NO_RULE_CONFIG.worker, "offPeak"), "high");
  assert.equal(defaultEffortForSlot(NO_RULE_CONFIG.worker, "peak"), "high");
  assert.equal(workerVariantsForSlot({}, "peak"), undefined);
  assert.equal(defaultEffortForSlot({}, "peak"), undefined);
});

test("shipped config maps every worker variant to the exact per-target effort", () => {
  const realCatalog = Object.values(CONFIG.worker.targets).map((target) => {
    const modelID = parseTarget(target).modelID;
    return {
      id: modelID,
      providerID: "opencode-go",
      modelID,
      limit: { context: 1000000 },
      settings: { temperature: 0.2 },
    };
  });
  const expected = {
    [CONFIG.worker.targets.offPeak]: {
      list: [["low", "low"], ["medium", "high"], ["high", "max"]],
      default: "high",
    },
    [CONFIG.worker.targets.peak]: {
      list: [["low", "none"], ["medium", "high"], ["high", "high"]],
      default: "high",
    },
  };
  for (const [target, want] of Object.entries(expected)) {
    const editor = fakeProviderEditor(realCatalog, "opencode-go");
    applyWorkerAliases(editor, { worker: WORKER }, target);
    for (const alias of [WORKER_ALIAS, WORKER_CAPPED_ALIAS]) {
      const draft = editor.get(alias);
      assert.deepEqual(
        draft.variants.map((v) => [v.id, v.settings.reasoningEffort]),
        want.list,
        `${alias} variants`,
      );
      assert.equal(draft.settings.reasoningEffort, want.default, `${alias} default effort`);
      assert.equal(draft.settings.temperature, 0.2, "other base settings survive");
      assert.equal(draft.modelID, parseTarget(target).modelID);
    }
    assert.equal(editor.get(WORKER_ALIAS).limit.context, 1000000);
    assert.equal(editor.get(WORKER_CAPPED_ALIAS).limit.context, 300000);
  }
});

test("default effort is medium's mapping on both targets; IDs stay stable when the target switches", () => {
  const editor = fakeProviderEditor(CATALOG);
  applyWorkerAliases(editor, NO_RULE_CONFIG, TARGET);
  const offPeakVariants = editor.get(WORKER_ALIAS).variants;
  assert.deepEqual(offPeakVariants.map((v) => v.id), ["low", "medium", "high"]);
  assert.equal(editor.get(WORKER_ALIAS).settings.reasoningEffort, "high");
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).settings.reasoningEffort, "high");
  assert.equal(editor.get(WORKER_ALIAS).modelID, "acme-v9-flash");
  assert.equal(editor.get(WORKER_ALIAS).limit.context, 1000000);
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).limit.context, 300000);

  applyWorkerAliases(editor, NO_RULE_CONFIG, PEAK_TARGET);
  const peakVariants = editor.get(WORKER_ALIAS).variants;
  assert.deepEqual(peakVariants.map((v) => v.id), ["low", "medium", "high"]);
  assert.deepEqual(peakVariants.map((v) => v.settings.reasoningEffort), ["none", "high", "high"]);
  assert.notDeepEqual(peakVariants, offPeakVariants);
  assert.deepEqual(editor.get(WORKER_CAPPED_ALIAS).variants, peakVariants);
  assert.equal(editor.get(WORKER_ALIAS).settings.reasoningEffort, "high");
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).settings.reasoningEffort, "high");
  assert.equal(editor.get(WORKER_ALIAS).modelID, "nova-2-turbo");
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).modelID, "nova-2-turbo");
  assert.equal(editor.get(WORKER_ALIAS).limit.context, 1048576);
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).limit.context, 300000);
});

test("legacy config without variants forces nothing and invalid mappings are ignored", () => {
  const legacy = configFor();
  delete legacy.worker.variants;
  delete legacy.worker.defaultVariant;
  const catalogVariants = [{ id: "legacy", settings: { reasoningEffort: "legacy-effort" } }];
  const editor = fakeProviderEditor([{ ...CATALOG[0], settings: { temperature: 0.3 }, variants: catalogVariants }]);
  applyWorkerAliases(editor, legacy, TARGET);
  assert.deepEqual(editor.get(WORKER_ALIAS).variants, catalogVariants);
  assert.deepEqual(editor.get(WORKER_ALIAS).settings, { temperature: 0.3 });
  assert.equal(editor.get(WORKER_ALIAS).modelID, "acme-v9-flash");

  const plainEditor = fakeProviderEditor(CATALOG);
  applyWorkerAliases(plainEditor, legacy, TARGET);
  assert.equal(plainEditor.get(WORKER_ALIAS).variants, undefined);
  assert.equal(plainEditor.get(WORKER_ALIAS).settings, undefined);

  const broken = configFor({
    variants: {
      low: { offPeak: "low", peak: "" },
      medium: { offPeak: "high", peak: "high" },
      high: { offPeak: "max", peak: 42 },
    },
    defaultVariant: "missing",
  });
  const brokenEditor = fakeProviderEditor(CATALOG);
  applyWorkerAliases(brokenEditor, broken, PEAK_TARGET);
  const draft = brokenEditor.get(WORKER_ALIAS);
  assert.deepEqual(draft.variants, [{ id: "medium", settings: { reasoningEffort: "high" } }]);
  assert.equal(draft.settings, undefined);
});

test("runtime refresh applies the rule and reports only actual target changes", async () => {
  let now = utc(5, 2, 0);
  const runtime = createWorkerRuntime({
    config: NO_RULE_CONFIG,
    fetchJson: async () => RUNTIME,
    now: () => now,
  });
  assert.equal(runtime.target, TARGET, "before the first fetch there is no rule");
  assert.deepEqual(await runtime.refresh(), { target: PEAK_TARGET, changed: true });
  assert.deepEqual(runtime.schedule, SCHEDULE);

  now = utc(10, 2, 0);
  assert.deepEqual(await runtime.refresh(), { target: TARGET, changed: true });
  assert.deepEqual(await runtime.refresh(), { target: TARGET, changed: false });

  const editor = fakeProviderEditor(CATALOG);
  applyWorkerAliases(editor, NO_RULE_CONFIG, runtime.target);
  assert.equal(editor.get(WORKER_ALIAS).modelID, "acme-v9-flash");
  assert.equal(editor.get(WORKER_CAPPED_ALIAS).modelID, "acme-v9-flash");
});

test("failed fetch keeps the cached rule; a rule-free document clears it", async () => {
  let document = RUNTIME;
  let fail = false;
  const runtime = createWorkerRuntime({
    config: NO_RULE_CONFIG,
    fetchJson: async () => {
      if (fail) throw new Error("offline");
      return document;
    },
    now: () => utc(5, 2, 0),
  });
  assert.deepEqual(await runtime.refresh(), { target: PEAK_TARGET, changed: true });
  fail = true;
  assert.deepEqual(await runtime.refresh(), { target: PEAK_TARGET, changed: false });
  assert.deepEqual(runtime.schedule, SCHEDULE, "cached rule survives a fetch failure");
  fail = false;
  document = { peakRules: {} };
  assert.deepEqual(await runtime.refresh(), { target: TARGET, changed: true });
  assert.equal(runtime.schedule, undefined, "no applicable rule means no switch");
});

test("fetch failure uses the optional config fallback schedule", async () => {
  const runtime = createWorkerRuntime({
    config: FALLBACK_CONFIG,
    fetchJson: async () => {
      throw new Error("offline");
    },
    now: () => utc(6, 2, 15),
  });
  assert.deepEqual(await runtime.refresh(), {
    target: PEAK_TARGET,
    changed: true,
  });
  assert.deepEqual(runtime.schedule, scheduleFromConfig(FALLBACK_CONFIG.worker));
  const offline = createWorkerRuntime({
    config: NO_RULE_CONFIG,
    fetchJson: async () => {
      throw new Error("offline");
    },
    now: () => utc(5, 2, 0),
  });
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await offline.refresh(), { target: TARGET, changed: false });
  assert.equal(offline.schedule, undefined);
});

test("index.ts fetches at setup, schedules one wake, reloads on change and clears its timer", async () => {
  const plugin = (await import("../../.agents/plugins/model-allowlist/index.ts")).default;
  assert.equal(plugin.id, "model-allowlist");

  // A rule covering every instant makes the expected target time-independent.
  // Keyed by the shipped ruleKey, so the wired plugin selects it.
  const always = {
    peakRules: {
      [WORKER.ruleKey]: {
        timezone: "UTC",
        peak: { days: [0, 1, 2, 3, 4, 5, 6], windowsUtc: [[0, 24]] },
        offPeak: { days: [], allDay: true },
      },
    },
  };

  const noRule = { peakRules: {} };

  async function run(documents, fire = false) {
    const requests = [];
    const calls = { model: 0, provider: 0, reloads: [] };

    const modelEditor = {
      list: () => [
        { providerID: "openai", id: "luna-272k", limit: { context: 1000000, input: 1000000 } },
      ],
      update(providerID, id, mutate) {
        const draft = { providerID, id, limit: { context: 1000000, input: 1000000 } };
        mutate(draft);
      },
    };
    const providerEditor = {
      drafts: new Map(),
      list: () => [],
      models: {
        update(providerID, id, mutate) {
          const draft = { providerID, id };
          mutate(draft);
          providerEditor.drafts.set(id, draft);
        },
      },
    };
    // Reloads replay the transforms, as OpenCode does after a provider/model
    // reload; no `session` property means any session switch would throw.
    let modelTransform, providerTransform;
    const ctx = {
      model: {
        transform: async (fn) => {
          calls.model++;
          modelTransform = fn;
          fn(modelEditor);
        },
        reload: async () => {
          calls.reloads.push("model");
          modelTransform(modelEditor);
        },
      },
      provider: {
        transform: async (fn) => {
          calls.provider++;
          providerTransform = fn;
          fn(providerEditor);
        },
        reload: async () => {
          calls.reloads.push("provider");
          providerTransform(providerEditor);
        },
      },
    };

    const originalFetch = globalThis.fetch;
    const originalSetTimeout = globalThis.setTimeout;
    const originalClearTimeout = globalThis.clearTimeout;
    const timers = [];
    const cleared = [];
    let fetches = 0;
    globalThis.fetch = async (url, init) => {
      requests.push({ url, init });
      const document = documents[Math.min(fetches++, documents.length - 1)];
      return { ok: true, status: 200, json: async () => document };
    };
    // No real waits: each scheduled timeout is captured and optionally fired
    // once, with its promise awaited, so refresh/reload is observable offline.
    globalThis.setTimeout = (fn, ms) => {
      const timer = { fn, ms };
      timers.push(timer);
      return timer;
    };
    globalThis.clearTimeout = (timer) => { cleared.push(timer); };
    try {
      const cleanup = await plugin.setup(ctx);
      assert.equal(typeof cleanup, "function");
      if (fire) {
        assert.equal(timers.length, 1);
        await timers[0].fn();
      }
      cleanup();
      return { requests, calls, providerEditor, timers, cleared };
    } finally {
      globalThis.fetch = originalFetch;
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    }
  }

  const wired = await run([always]);
  assert.equal(wired.requests.length, 1);
  assert.equal(wired.requests[0].url, CONFIG.worker.rulesUrl);
  assert.ok(wired.requests[0].init?.signal instanceof AbortSignal, "bounded fetch");
  assert.equal(wired.calls.model, 1);
  assert.equal(wired.calls.provider, 1);
  assert.deepEqual(wired.calls.reloads, [], "no reload before a target change");
  assert.equal(wired.providerEditor.drafts.get(WORKER_ALIAS).modelID, WORKER.targets.peak.split("/")[1]);
  assert.equal(wired.providerEditor.drafts.get(WORKER_CAPPED_ALIAS).modelID, WORKER.targets.peak.split("/")[1]);
  assert.equal(wired.providerEditor.drafts.get(WORKER_CAPPED_ALIAS).limit.context, 300000);
  assert.equal(wired.timers.length, 1, "exactly one self-scheduled wake");
  assert.ok(
    wired.timers[0].ms >= 1000 && wired.timers[0].ms <= 86400000,
    `delay must be clamped to [1s, 24h], got ${wired.timers[0].ms}`,
  );
  assert.deepEqual(wired.cleared, wired.timers, "cleanup clears the timeout");

  const changed = await run([noRule, always], true);
  assert.equal(changed.requests.length, 2, "one setup fetch plus one wake refresh");
  assert.deepEqual(changed.calls.reloads, ["provider", "model"], "one reload pair on a target change");
  assert.equal(changed.providerEditor.drafts.get(WORKER_ALIAS).modelID, WORKER.targets.peak.split("/")[1]);
  assert.equal(changed.providerEditor.drafts.get(WORKER_CAPPED_ALIAS).modelID, WORKER.targets.peak.split("/")[1]);
  assert.equal(changed.timers.length, 2, "the wake schedules the next timeout");
  assert.deepEqual(changed.cleared, [changed.timers[1]], "cleanup clears the pending timeout");

  const unchanged = await run([noRule, noRule], true);
  assert.deepEqual(
    unchanged.calls.reloads,
    ["provider"],
    "refresh the provider catalog but do not reload the model list when unchanged",
  );
  assert.equal(unchanged.timers.length, 2);

  const idle = await run([noRule]);
  assert.equal(idle.providerEditor.drafts.get(WORKER_ALIAS).modelID, WORKER.targets.offPeak.split("/")[1]);
  assert.equal(idle.providerEditor.drafts.get(WORKER_CAPPED_ALIAS).modelID, WORKER.targets.offPeak.split("/")[1]);
});
