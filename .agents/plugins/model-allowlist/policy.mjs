// Pure policy for the repo-loaded model-allowlist plugin. No OpenCode imports
// and no side effects: unit-testable with `node --test`. All decisions come
// from config.json; every editor body only calls the editor passed in.
//
// `policies` is keyed by providerID: absent = untouched, `enabled` non-empty =
// whitelist, empty = blacklist, `disabled` always wins, `limits` are downward
// numeric ceilings.
export function isSelectable(modelID, enabled, denied) {
  if (denied.has(modelID)) return false
  return enabled.size === 0 || enabled.has(modelID)
}

export function capFor(modelID, limits) {
  if (!limits || !Object.hasOwn(limits, modelID)) return undefined
  return limits[modelID]
}

// `editor.list()` discovers models; each model's providerID selects its policy.
// Hide with draft.enabled = false, never editor.remove(): config-listed models
// ignore removal (issue #63100). Config-declared aliases are re-applied after
// transforms, so caps/visibility for them also need the global config entry.
export function applyPolicy(editor, config) {
  const policies = config.policies ?? {}
  for (const model of editor.list()) {
    const policy = Object.hasOwn(policies, model.providerID)
      ? policies[model.providerID]
      : undefined
    if (!policy) continue
    const enabled = new Set(policy.enabled)
    const selectable = isSelectable(model.id, enabled, new Set(policy.disabled))
    const cap = selectable ? capFor(model.id, policy.limits) : undefined
    if (selectable && !cap) continue
    editor.update(model.providerID, model.id, (draft) => {
      if (!selectable) {
        draft.enabled = false
        return
      }
      if (cap.context !== undefined && typeof draft.limit?.context === "number")
        draft.limit.context = Math.min(draft.limit.context, cap.context)
      if (cap.input !== undefined && typeof draft.limit?.input === "number")
        draft.limit.input = Math.min(draft.limit.input, cap.input)
      // A whitelisted alias stays selectable even if a copied template was
      // hidden by an earlier transform replay.
      if (enabled.has(model.id)) draft.enabled = true
    })
  }
}

// --- Time-aware worker aliases (issue #59) ---------------------------------
//
// Two stable aliases forward to ONE model at any instant. When they switch is
// data: `peakRules` is looked up by a normalized target ID (or ruleKey). The
// capped alias only lowers limit.context. A free target is refused in either
// slot, including after a rule change.
export const WORKER_ALIAS = "worker"
export const WORKER_CAPPED_ALIAS = "worker-300k"
// Copying the target definition makes aliases inherit picker names; explicit
// names keep them visible as distinct entries.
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

// Drop the provider prefix, lowercase, keep dots used by versioned slugs.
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

// UTC hour pairs ([1,4] = 01:00-04:00) become [startMin, endMin) minute pairs;
// end is exclusive in both the tracker and the source document.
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

// Runtime-first schedule selection from a top-level `peakRules` map, keyed by
// the configured off-peak target (or `worker.ruleKey`). Malformed/non-UTC rules
// are ignored. `minutesBefore` is a config parameter, never a hardcoded time.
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
// windowsUtc, minutesBefore? }.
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

// Runtime rule first, then fallback, then no schedule (no switch).
export function resolveSchedule(runtimeDocument, workerConfig) {
  return parsePeakRules(
    runtimeDocument,
    workerConfig?.targets?.offPeak,
    workerConfig?.ruleKey,
    workerConfig?.minutesBefore,
  ) ?? scheduleFromConfig(workerConfig)
}

// Inside a rule day and a [start, end) window, or its leading buffer. Buffers
// compare whole minutes and clamp at 00:00, never wrapping into the prior day.
export function isPeakSafe(dateUtc, schedule) {
  if (!schedule?.days.includes(dateUtc.getUTCDay())) return false
  const minute = dateUtc.getUTCHours() * 60 + dateUtc.getUTCMinutes()
  const before = schedule.minutesBefore ?? 0
  for (const [start, end] of schedule.windows) {
    if (minute >= Math.max(0, start - before) && minute < end) return true
  }
  return false
}

export function nextUtcMidnight(dateUtc) {
  return new Date(
    Date.UTC(dateUtc.getUTCFullYear(), dateUtc.getUTCMonth(), dateUtc.getUTCDate() + 1),
  )
}

// Next instant strictly after `dateUtc` where isPeakSafe changes, from the
// clamped buffer starts, exclusive ends and UTC midnights over eight days.
// No change in range -> next midnight; no windows -> undefined.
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

// Off-peak unless the schedule says otherwise; both target slots refuse free.
export function workerTarget(dateUtc, workerConfig, schedule) {
  const targets = workerConfig?.targets
  if (!targets) throw new Error("Worker has no configured targets")
  for (const target of [targets.offPeak, targets.peak]) {
    if (typeof target === "string" && parseTarget(target).modelID.endsWith("-free"))
      throw new Error(`Worker must never forward to a free model: ${target}`)
  }
  return isPeakSafe(dateUtc, schedule) ? targets.peak : targets.offPeak
}

// Both aliases carry the target's modelID; only the capped one gets a lower
// context. Separate from workerTarget so transforms replay a mutable snapshot.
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

export function workerAliases(config, dateUtc = new Date(), schedule) {
  return aliasesForTarget(config, workerTarget(dateUtc, config.worker, schedule))
}

// --- Worker reasoning variants ---------------------------------------------
//
// `worker.variants` maps STABLE variant IDs to per-slot reasoning efforts.
// Missing/invalid entries are ignored, so legacy configs force nothing.
export const WORKER_VARIANT_IDS = ["low", "medium", "high"]

// Anything not the configured peak target is off-peak (the no-rule default).
export function workerSlotForTarget(target, workerConfig) {
  const peak = workerConfig?.targets?.peak
  return typeof peak === "string" && typeof target === "string" && target === peak
    ? "peak"
    : "offPeak"
}

function mappedEffort(variants, id, slot) {
  if (!variants || typeof variants !== "object" || Array.isArray(variants)) return undefined
  if (!Object.hasOwn(variants, id)) return undefined
  const entry = variants[id]
  if (!entry || typeof entry !== "object" || Array.isArray(entry) || !Object.hasOwn(entry, slot))
    return undefined
  const effort = entry[slot]
  return typeof effort === "string" && effort.trim() !== "" ? effort : undefined
}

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

// Core resolves a variant literally named "default" to "no variant", so the
// default effort is written into the alias's base settings instead.
export function defaultEffortForSlot(workerConfig, slot) {
  const id = workerConfig?.defaultVariant
  if (typeof id !== "string") return undefined
  return mappedEffort(workerConfig?.variants, id, slot)
}

// Copy the target's catalog definition so aliases inherit capabilities/cost,
// then overlay stable names, forwarding ID, cap, variants and default effort.
// Core resets id/providerID to the alias afterwards.
export function applyWorkerAliases(editor, config, target) {
  const aliases = aliasesForTarget(config, target)
  const providerID = aliases[0].providerID
  const record = editor.list().find((p) => p.provider?.id === providerID)
  const slot = workerSlotForTarget(target, config.worker)
  const variants = workerVariantsForSlot(config.worker, slot)
  const defaultEffort = defaultEffortForSlot(config.worker, slot)
  for (const alias of aliases) {
    const direct = record?.models?.get(alias.modelID)
    // A target may itself be a config/plugin alias; resolve one hop so the
    // forwarded row inherits real capabilities/cost regardless of transform
    // order. Never chain further: the worker alias points at the catalog ID.
    const base = direct && direct.id !== direct.modelID
      ? record.models.get(direct.modelID) ?? direct
      : direct
    editor.models.update(alias.providerID, alias.aliasID, (draft) => {
      if (base) Object.assign(draft, structuredClone(base))
      draft.name =
        alias.aliasID === WORKER_ALIAS ? WORKER_ALIAS_NAME : WORKER_CAPPED_ALIAS_NAME
      // A worker target may be an older concrete model hidden from the picker.
      draft.enabled = true
      draft.modelID = base?.modelID ?? alias.modelID
      if (alias.limit) draft.limit = { ...draft.limit, ...alias.limit }
      if (variants) draft.variants = structuredClone(variants)
      if (defaultEffort !== undefined)
        draft.settings = { ...draft.settings, reasoningEffort: defaultEffort }
    })
  }
}

// Offline-testable worker loop: the fetcher is injected. A failed fetch keeps
// the last rule; `document` is exposed so the family aliases can reuse the
// same bounded fetch for their free-quota evidence.
export function createWorkerRuntime({ config, fetchJson, now = () => new Date() }) {
  let schedule
  let document
  let currentTarget = workerTarget(now(), config.worker, undefined)
  return {
    get schedule() { return schedule },
    get target() { return currentTarget },
    get document() { return document },
    async refresh() {
      let fetched
      try {
        fetched = await fetchJson(config.worker.rulesUrl)
      } catch {
        fetched = undefined
      }
      if (fetched !== undefined && fetched !== null) document = fetched
      if (fetched !== undefined && fetched !== null)
        schedule = resolveSchedule(fetched, config.worker)
      else if (schedule === undefined)
        schedule = scheduleFromConfig(config.worker) // first fetch failed
      const target = workerTarget(now(), config.worker, schedule)
      const changed = target !== currentTarget
      currentTarget = target
      return { target, changed }
    },
  }
}

// --- Generic family latest aliases -----------------------------------------
//
// A family rule is keyed "providerID/family". Its alias forwards to the
// highest stable numeric version of that family in the SAME provider's
// registered catalog. release_date is never an ordering source: model IDs are
// versioned by a config pattern with a named `version` group. Unknown/ambiguous
// IDs, missing catalog definitions and unavailable providers fail closed.

// Config pattern -> numeric tuple. Only ^...$ patterns with a named `version`
// group of dot-separated integers are accepted.
export function versionTuple(pattern, id) {
  if (typeof pattern !== "string" || typeof id !== "string") return undefined
  if (!pattern.startsWith("^") || !pattern.endsWith("$")) return undefined
  let re
  try { re = new RegExp(pattern) } catch { return undefined }
  const raw = re.exec(id)?.groups?.version
  if (!/^\d+(?:\.\d+)*$/.test(raw ?? "")) return undefined
  const tuple = raw.split(".").map(Number)
  return tuple.every(Number.isSafeInteger) ? tuple : undefined
}

// Lexicographic numeric comparison, zero-padded: [6] < [6,1], [4] < [5].
export function compareVersions(a, b) {
  const left = Array.isArray(a) ? a : []
  const right = Array.isArray(b) ? b : []
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff !== 0) return diff < 0 ? -1 : 1
  }
  return 0
}

export const PRERELEASE =
  /(?:^|[-_.])(?:preview|alpha|beta|rc|experimental)(?:[-_.]?\d+)*(?=$|[-_.])/i
const STABLE_STATUSES = new Set(["active", "stable", "final"])
const NON_STABLE_STATUSES = new Set(["deprecated", "preview", "alpha", "beta", "rc", "experimental"])

export function shouldHideFamilyModel(model, pattern, targetVersion) {
  const version = versionTuple(pattern, model.id)
  if (!version) return false
  const status = typeof model.status === "string" ? model.status.toLowerCase() : undefined
  return PRERELEASE.test(model.id) || NON_STABLE_STATUSES.has(status) ||
    (STABLE_STATUSES.has(status) && compareVersions(version, targetVersion) < 0)
}

// The family alias manager (candidate collection, version ranking, free-quota
// evidence and alias transforms) lives in index.ts: the ratchet caps every
// plugin file at 400 lines. The pure version selector is here, so it stays
// directly unit-testable without importing the OpenCode plugin runtime.
