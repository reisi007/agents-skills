// Pure policy for the repo-loaded model allowlist plugin. No OpenCode imports
// and no side effects: unit-testable with `node --test`.
//
// config.json holds one independent policy per provider under `policies`.
// A provider with no policy entry is left completely untouched by the plugin;
// a provider's own `enabled` / `disabled` / `limits` apply only to its models.
// `enabled` non-empty = whitelist mode: only listed model IDs are selectable.
// `enabled` empty = blacklist mode: everything except `disabled` is selectable.
// `disabled` always wins, in both modes.
export function isSelectable(modelID, enabled, denied) {
  if (denied.has(modelID)) return false
  return enabled.size === 0 || enabled.has(modelID)
}

// Configured cap for a model ID as { context?, input? }, or undefined when
// there is no cap entry. Never fall back to a prototype property.
export function capFor(modelID, limits) {
  if (!limits || !Object.hasOwn(limits, modelID)) return undefined
  return limits[modelID]
}

// The transform body, kept pure: it only calls the editor passed in, so a
// node test can run a fake editor and observe every update. The policies map
// comes from config.json, making the per-provider mechanism testable.
//
// `editor.list()` is called without a provider argument to discover models,
// then each model's providerID selects its policy; without one, continue.
// `editor.update()` takes a synchronous draft; hide a model with
// `draft.enabled = false`, never `editor.remove()` (a silent no-op for
// config-listed models, issue #63100). For aliases declared in global
// opencode.jsonc that config wins after transforms, so changing their
// visibility/cap requires editing that config and config.json; this transform
// is authoritative for catalog models not declared there.
export function applyPolicy(editor, config) {
  const policies = config.policies ?? {}
  for (const model of editor.list()) {
    const policy = Object.hasOwn(policies, model.providerID)
      ? policies[model.providerID]
      : undefined
    if (!policy) continue
    const enabled = new Set(policy.enabled)
    const denied = new Set(policy.disabled)
    const selectable = isSelectable(model.id, enabled, denied)
    const cap = selectable ? capFor(model.id, policy.limits) : undefined
    if (selectable && !cap) continue
    editor.update(model.providerID, model.id, (draft) => {
      if (!selectable) {
        draft.enabled = false
        return
      }
      // Lower only existing numeric limits; never raise or invent one.
      if (cap.context !== undefined && typeof draft.limit?.context === "number") {
        draft.limit.context = Math.min(draft.limit.context, cap.context)
      }
      if (cap.input !== undefined && typeof draft.limit?.input === "number") {
        draft.limit.input = Math.min(draft.limit.input, cap.input)
      }
    })
  }
}

// --- Time-aware worker aliases (issue #59) ---------------------------------
//
// Two stable aliases forward to ONE underlying model at any instant. When and
// whether they switch is DATA: the runtime peakRules document is looked up by
// a normalized target ID (or an optional config rule key override). No switch
// times live here. Without an applicable rule — and without an explicit config
// fallback — there is no switch and both aliases stay on the off-peak target.
// The capped alias differs only by the client-side `limit.context` cap; it is
// NOT a separate catalog model, and neither target is ever a free model.

export const WORKER_ALIAS = "worker"
export const WORKER_CAPPED_ALIAS = "worker-300k"

// Stable picker labels. The aliases copy the target's catalog definition, so
// without an explicit name they inherit the target's name and are invisible as
// separate entries in the model picker. IDs stay plugin-owned and unchanged.
export const WORKER_ALIAS_NAME = "Worker"
export const WORKER_CAPPED_ALIAS_NAME = "Worker (300k)"

// "provider/model" -> { providerID, modelID }. Fail closed on bad config.
export function parseTarget(target) {
  if (typeof target !== "string") throw new Error(`Invalid worker target: ${target}`)
  const slash = target.indexOf("/")
  if (slash <= 0 || slash === target.length - 1)
    throw new Error(`Invalid worker target: ${target}`)
  return { providerID: target.slice(0, slash), modelID: target.slice(slash + 1) }
}

// "provider/model" or bare key -> document lookup key: lowercase, drop the
// provider prefix and punctuation, keep dots used by versioned slugs.
function normalizeRuleKey(value) {
  if (typeof value !== "string") return undefined
  const slash = value.lastIndexOf("/")
  const key = (slash >= 0 ? value.slice(slash + 1) : value)
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, "")
  return key || undefined
}

function isUtc(timezone) {
  return typeof timezone === "string" && timezone.toUpperCase() === "UTC"
}

function normalizeDays(days) {
  if (!Array.isArray(days)) return undefined
  const unique = [...new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
  return unique.length ? unique : undefined
}

// UTC hour pairs ([1,4] = 01:00-04:00) become [startMin, endMin) minute pairs:
// the source document and the price tracker both treat `end` as exclusive.
// The configurable leading buffer is subtracted at use time.
function normalizeWindows(hours, minutesBefore) {
  if (!Array.isArray(hours) || hours.length === 0) return undefined
  const windows = []
  for (const pair of hours) {
    if (!Array.isArray(pair) || pair.length !== 2) return undefined
    const [start, end] = pair
    if (!Number.isInteger(start) || !Number.isInteger(end)) return undefined
    if (start < 0 || end > 24 || start >= end) return undefined
    windows.push([start * 60, end * 60])
  }
  const before = Number.isFinite(minutesBefore) && minutesBefore >= 0 ? minutesBefore : 0
  return { windows, minutesBefore: before }
}

// Runtime-first schedule selection from a top-level `peakRules` map. The key
// comes from the configured off-peak target, or from an optional generic
// `worker.ruleKey` override. `minutesBefore` is a policy parameter passed in,
// never a hardcoded switch time. Unusable/non-UTC rules are ignored.
export function parsePeakRules(document, offPeakTarget, overrideKey, minutesBefore = 0) {
  const rules = document?.peakRules
  if (!rules || typeof rules !== "object" || Array.isArray(rules)) return undefined
  const key = normalizeRuleKey(overrideKey ?? offPeakTarget)
  if (!key || !Object.hasOwn(rules, key)) return undefined
  const rule = rules[key]
  if (!isUtc(rule?.timezone)) return undefined
  const days = normalizeDays(rule.peak?.days)
  const hours = normalizeWindows(rule.peak?.windowsUtc, minutesBefore)
  if (!days || !hours) return undefined
  return { timezone: "UTC", days, ...hours }
}

// Optional explicit fallback: `worker.schedule` = { timezone, days,
// windowsUtc, minutesBefore? }. An empty/missing slot yields no schedule.
export function scheduleFromConfig(workerConfig) {
  const fallback = workerConfig?.schedule
  if (!fallback || typeof fallback !== "object" || Array.isArray(fallback)) return undefined
  if (!isUtc(fallback.timezone ?? workerConfig?.timezone)) return undefined
  const days = normalizeDays(fallback.days)
  const hours = normalizeWindows(
    fallback.windowsUtc,
    fallback.minutesBefore ?? workerConfig?.minutesBefore,
  )
  if (!days || !hours) return undefined
  return { timezone: "UTC", days, ...hours }
}

// Runtime rule first, then the config fallback, then no schedule at all.
export function resolveSchedule(runtimeDocument, workerConfig) {
  return parsePeakRules(
    runtimeDocument,
    workerConfig?.targets?.offPeak,
    workerConfig?.ruleKey,
    workerConfig?.minutesBefore,
  ) ?? scheduleFromConfig(workerConfig)
}

// True when the UTC instant is inside a rule day and a [start, end) window, or
// inside the leading buffer of one. The window end is exclusive (`end` hour
// belongs to off-peak), matching the source document. Buffer starts are
// compared on whole minutes, so a 15-minute buffer before 01:00 starts at
// exactly 00:45. A window starting at midnight clamps its buffer at 00:00: it
// must not wrap back into the previous day.
export function isPeakSafe(dateUtc, schedule) {
  if (!schedule?.days.includes(dateUtc.getUTCDay())) return false
  const minute = dateUtc.getUTCHours() * 60 + dateUtc.getUTCMinutes()
  const before = schedule.minutesBefore ?? 0
  for (const [start, end] of schedule.windows) {
    if (minute >= Math.max(0, start - before) && minute < end) return true
  }
  return false
}

// Next UTC midnight strictly after a date; shared with the plugin's daily refresh.
export function nextUtcMidnight(dateUtc) {
  return new Date(
    Date.UTC(dateUtc.getUTCFullYear(), dateUtc.getUTCMonth(), dateUtc.getUTCDate() + 1),
  )
}

// Next instant strictly after `dateUtc` where `isPeakSafe` changes, so callers
// sleep at real boundaries instead of polling. Candidates: each window's
// clamped leading-buffer start, its exclusive end and UTC midnights over eight
// days. No change in range falls back to the next midnight (daily refresh);
// `undefined` with no schedule/windows lets the caller schedule that midnight
// itself. No times are hardcoded — every instant comes from the rule data.
export function nextTransition(dateUtc, schedule) {
  const windows = schedule?.windows
  if (!Array.isArray(windows) || windows.length === 0) return undefined
  const usable = windows.filter(
    (pair) =>
      Array.isArray(pair) &&
      pair.length === 2 &&
      Number.isInteger(pair[0]) &&
      Number.isInteger(pair[1]) &&
      pair[0] >= 0 &&
      pair[1] > pair[0] &&
      pair[1] <= 1440,
  )
  if (usable.length === 0) return undefined

  const before =
    Number.isFinite(schedule.minutesBefore) && schedule.minutesBefore >= 0
      ? schedule.minutesBefore
      : 0
  const current = isPeakSafe(dateUtc, schedule)
  const after = dateUtc.getTime()
  const firstMidnight = Date.UTC(
    dateUtc.getUTCFullYear(), dateUtc.getUTCMonth(), dateUtc.getUTCDate(),
  )
  const dayMs = 86_400_000
  let next
  for (let day = 0; day < 8; day++) {
    const midnight = firstMidnight + day * dayMs
    const candidates = [midnight]
    for (const [start, end] of usable) {
      candidates.push(midnight + Math.max(0, start - before) * 60_000)
      candidates.push(midnight + end * 60_000)
    }
    for (const ms of candidates) {
      if (ms <= after || (next !== undefined && ms >= next)) continue
      if (isPeakSafe(new Date(ms), schedule) !== current) next = ms
    }
  }
  return next === undefined ? nextUtcMidnight(dateUtc) : new Date(next)
}

// The configured "provider/model" target for an instant. With no schedule, or
// outside peak, both aliases use the off-peak target. Free models are refused
// in BOTH slots, even when the other slot is the one selected.
export function workerTarget(dateUtc, workerConfig, schedule) {
  const targets = workerConfig?.targets
  if (!targets) throw new Error("Worker has no configured targets")
  for (const target of [targets.offPeak, targets.peak]) {
    if (typeof target === "string" && parseTarget(target).modelID.endsWith("-free"))
      throw new Error(`Worker must never forward to a free model: ${target}`)
  }
  return isPeakSafe(dateUtc, schedule) ? targets.peak : targets.offPeak
}

// Both aliases carry the same forwarding modelID; only the capped one gets a
// lower context budget. Kept separate from workerTarget so a plugin transform
// can replay aliases from a mutable target snapshot without recomputing time.
export function aliasesForTarget(config, target) {
  const { providerID, modelID } = parseTarget(target)
  if (modelID.endsWith("-free"))
    throw new Error(`Worker must never forward to a free model: ${target}`)
  return [
    { providerID, aliasID: WORKER_ALIAS, modelID, limit: undefined },
    {
      providerID,
      aliasID: WORKER_CAPPED_ALIAS,
      modelID,
      limit: { context: config.worker.limit.context },
    },
  ]
}

// Pure alias definitions for an instant, with an optional already-resolved
// schedule (defaults to now, for plugin use).
export function workerAliases(config, dateUtc = new Date(), schedule) {
  return aliasesForTarget(config, workerTarget(dateUtc, config.worker, schedule))
}

// --- Reasoning variants for the worker aliases ------------------------------
//
// `worker.variants` is a generic target-slot -> effort map: its keys are STABLE
// variant IDs and each value maps the two slots to a reasoning-effort string.
// No effort value and no target-specific name is hardcoded here. Missing or
// invalid entries are ignored, so a partial/legacy config never writes an
// undefined or bogus effort into a catalog model.
export const WORKER_VARIANT_IDS = ["low", "medium", "high"]

// The selected target identifies the slot. Anything that is not the configured
// peak target is off-peak, which is also the no-rule default.
export function workerSlotForTarget(target, workerConfig) {
  const peak = workerConfig?.targets?.peak
  return typeof peak === "string" && typeof target === "string" && target === peak
    ? "peak"
    : "offPeak"
}

// A mapped effort is used only when it is a real, non-empty string.
function mappedEffort(variants, id, slot) {
  if (!variants || typeof variants !== "object" || Array.isArray(variants)) return undefined
  if (!Object.hasOwn(variants, id)) return undefined
  const entry = variants[id]
  if (!entry || typeof entry !== "object" || Array.isArray(entry) || !Object.hasOwn(entry, slot))
    return undefined
  const effort = entry[slot]
  return typeof effort === "string" && effort.trim() !== "" ? effort : undefined
}

// Stable variant entries for one slot: the IDs never change when the target
// switches, only settings.reasoningEffort does. Undefined when there is no
// usable map, so a legacy config keeps whatever variants the catalog provides.
export function workerVariantsForSlot(workerConfig, slot) {
  const variants = workerConfig?.variants
  if (!variants || typeof variants !== "object" || Array.isArray(variants)) return undefined
  const result = []
  for (const id of WORKER_VARIANT_IDS) {
    const effort = mappedEffort(variants, id, slot)
    if (effort !== undefined) result.push({ id, settings: { reasoningEffort: effort } })
  }
  return result.length ? result : undefined
}

// The default is applied to the alias BASE settings: core resolves a variant
// ID literally named "default" to "no variant" before looking up model.variants,
// so a variant with that ID could never carry settings.
export function defaultEffortForSlot(workerConfig, slot) {
  const id = workerConfig?.defaultVariant
  if (typeof id !== "string") return undefined
  return mappedEffort(workerConfig?.variants, id, slot)
}

// The editor body called from ctx.provider.transform. It copies the target's
// catalog definition so the alias inherits capabilities/cost, then sets the
// distinct picker names, the forwarding modelID, the capped alias's
// limit.context, the stable variant list and the default reasoning effort in
// base settings (there is no usable
// "default" variant ID upstream). Core's editor.models.update resets
// id/providerID to the alias afterwards.
export function applyWorkerAliases(editor, config, target) {
  const aliases = aliasesForTarget(config, target)
  const providerID = aliases[0].providerID
  const record = editor.list().find((p) => p.provider?.id === providerID)
  const slot = workerSlotForTarget(target, config.worker)
  const variants = workerVariantsForSlot(config.worker, slot)
  const defaultEffort = defaultEffortForSlot(config.worker, slot)
  for (const alias of aliases) {
    const base = record?.models?.get(alias.modelID)
    editor.models.update(alias.providerID, alias.aliasID, (draft) => {
      if (base) Object.assign(draft, structuredClone(base))
      draft.name =
        alias.aliasID === WORKER_ALIAS ? WORKER_ALIAS_NAME : WORKER_CAPPED_ALIAS_NAME
      draft.modelID = alias.modelID
      if (alias.limit) draft.limit = { ...draft.limit, ...alias.limit }
      if (variants) draft.variants = structuredClone(variants)
      if (defaultEffort !== undefined)
        draft.settings = { ...draft.settings, reasoningEffort: defaultEffort }
    })
  }
}

// Offline-testable runtime loop. The fetcher is injected; the plugin supplies
// a bounded global fetch. A failed fetch keeps the last known rule; a
// successful document with no applicable rule clears it (no switch, except
// for an explicit config fallback). `changed` drives plugin reloads.
export function createWorkerRuntime({ config, fetchJson, now = () => new Date() }) {
  let schedule
  let currentTarget = workerTarget(now(), config.worker, undefined)
  return {
    get schedule() {
      return schedule
    },
    get target() {
      return currentTarget
    },
    async refresh() {
      let document
      try {
        document = await fetchJson(config.worker.rulesUrl)
      } catch {
        document = undefined
      }
      if (document !== undefined && document !== null) {
        schedule = resolveSchedule(document, config.worker)
      } else if (schedule === undefined) {
        // First fetch failed: use the explicit config fallback if there is one.
        schedule = scheduleFromConfig(config.worker)
      }
      const target = workerTarget(now(), config.worker, schedule)
      const changed = target !== currentTarget
      currentTarget = target
      return { target, changed }
    },
  }
}
