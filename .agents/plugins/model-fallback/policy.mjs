// Pure policy for the repo-loaded model-fallback plugin. No OpenCode imports
// and no side effects: unit-testable with `node --test`. Every decision comes
// from config.json; the caller supplies the session selection, the attempted
// model and the cooldown state.

// "provider/model[#variant]" -> { providerID, id, variant? }. Mirrors the
// core Model.Ref grammar: split at the first `/` and at the first `#` after
// it, nothing is trimmed, provider and id must be non-empty, and neither the
// provider nor the variant may contain another `#` (an empty variant is
// invalid, not absent).
export function parseModelRef(value) {
  if (typeof value !== "string") return undefined
  const slash = value.indexOf("/")
  if (slash <= 0) return undefined
  const providerID = value.slice(0, slash)
  const hash = value.indexOf("#", slash + 1)
  const id = value.slice(slash + 1, hash === -1 ? undefined : hash)
  const variant = hash === -1 ? undefined : value.slice(hash + 1)
  if (
    !id ||
    providerID.includes("#") ||
    (variant !== undefined && (!variant || variant.includes("#")))
  )
    return undefined
  return { providerID, id, ...(variant ? { variant } : {}) }
}

// Canonical "provider/model" or "provider/model#variant"; undefined when the
// ref cannot be parsed.
export function formatModelRef(ref) {
  const parsed = normalize(ref)
  if (!parsed) return undefined
  return parsed.variant
    ? `${parsed.providerID}/${parsed.id}#${parsed.variant}`
    : `${parsed.providerID}/${parsed.id}`
}

// Cooldown key: "provider/model" without a variant. Accepts a ref object or a
// string; undefined when unparseable.
export function modelKey(refOrString) {
  const parsed = normalize(refOrString)
  return parsed ? `${parsed.providerID}/${parsed.id}` : undefined
}

function normalize(value) {
  if (typeof value === "string") return parseModelRef(value)
  if (!value || typeof value !== "object") return undefined
  const { providerID, id, variant } = value
  if (typeof providerID !== "string" || !providerID) return undefined
  if (typeof id !== "string" || !id) return undefined
  return typeof variant === "string" && variant
    ? { providerID, id, variant }
    : { providerID, id }
}

// Chain entries in order, nested chain keys expanded in place. The entry itself
// stays a candidate; its own chain follows it. Root is excluded, duplicates and
// cycles are cut through one shared `seen` set, malformed entries are skipped.
export function expandChain(chains, root, seen = new Set()) {
  const out = []
  const visit = (entries, visited) => {
    if (!Array.isArray(entries)) return
    for (const entry of entries) {
      const ref = parseModelRef(entry)
      if (!ref) continue
      const key = modelKey(ref)
      if (!key || key === root || visited.has(key)) continue
      visited.add(key)
      out.push(formatModelRef(ref))
      if (chains && Object.hasOwn(chains, key)) visit(chains[key], visited)
    }
  }
  visit(chains?.[root], seen)
  return out
}

// Quota/budget failure iff its type is one of the configured error types.
export function isQuotaFailure(error, types) {
  return Array.isArray(types) && types.includes(error?.type)
}

// retryAfterMs when finite and non-negative, else the configured cooldown;
// clamped to [minCooldownMs, maxCooldownMs]. The defaults mirror config.json.
export function cooldownMsFor(error, config = {}) {
  const requested = error?.retryAfterMs
  const configured = config.cooldownMs
  const base =
    Number.isFinite(requested) && requested >= 0
      ? requested
      : Number.isFinite(configured) && configured >= 0
        ? configured
        : 900_000
  return Math.min(
    Math.max(base, config.minCooldownMs ?? 60_000),
    config.maxCooldownMs ?? 86_400_000,
  )
}

// First chain entry that is not cooling, is available when a key set is given,
// and matches the optional provider filter.
export function pickFallback(chain, { cooling = new Set(), available, providerID } = {}) {
  const cooled = cooling instanceof Set ? cooling : new Set(cooling ?? [])
  for (const entry of chain ?? []) {
    const ref = parseModelRef(entry)
    if (!ref) continue
    const key = modelKey(ref)
    if (!key || cooled.has(key)) continue
    if (available && typeof available.has === "function" && !available.has(key)) continue
    if (providerID !== undefined && ref.providerID !== providerID) continue
    return ref
  }
  return undefined
}

// Per-request resolve: only while the selected model's own chain key is
// cooling, and only to a model of the SAME provider (the resolve hook cannot
// cross providers).
export function planResolve({ chains, selected, cooling, available } = {}) {
  const key = modelKey(selected)
  if (!key || !chains || !Object.hasOwn(chains, key)) return undefined
  const cooled = cooling instanceof Set ? cooling : new Set(cooling ?? [])
  if (!cooled.has(key)) return undefined
  const providerID = key.slice(0, key.indexOf("/"))
  return pickFallback(expandChain(chains, key), { cooling: cooled, available, providerID })
}

// Retry plan for a failed attempt: mark its key, then pick the first usable
// entry of the session selection's chain (falling back to the attempted
// model's own chain). A pick needs a session switch unless the next attempt's
// resolve hook routes on its own: that hook keys on the request's selected
// model, so the selection must itself be a cooling chain root. A cross-provider
// pick never resolves, so it always switches.
export function planRetry({ chains, selected, attempted, cooling, available } = {}) {
  const mark = modelKey(attempted)
  if (!mark) return undefined
  const map = chains ?? {}
  const selectedKey = modelKey(selected)
  const root =
    selectedKey && Object.hasOwn(map, selectedKey)
      ? selectedKey
      : Object.hasOwn(map, mark)
        ? mark
        : undefined
  const cooled = cooling instanceof Set ? cooling : new Set(cooling ?? [])
  // The caller marks the failed key first; repeat it so a stale caller cannot
  // retry the model that just failed.
  cooled.add(mark)
  const next = root ? pickFallback(expandChain(map, root), { cooling: cooled, available }) : undefined
  const attemptedProvider = mark.slice(0, mark.indexOf("/"))
  const routes =
    next !== undefined &&
    next.providerID === attemptedProvider &&
    planResolve({ chains: map, selected: selected ?? attempted, cooling: cooled, available }) !== undefined
  return {
    mark,
    ...(next ? { next } : {}),
    switchSession: next !== undefined && !routes,
  }
}

// In-memory cooldown set with an injectable clock. Expiry is exclusive at
// `expiry <= now`; expired entries are pruned on read.
export class CooldownStore {
  constructor(now = () => Date.now()) {
    this.now = now
    this.entries = new Map()
  }

  mark(key, durationMs) {
    if (typeof key !== "string" || !key) return
    if (!Number.isFinite(durationMs) || durationMs < 0) return
    this.entries.set(key, this.now() + durationMs)
  }

  isCooling(key) {
    const expiry = this.entries.get(key)
    if (expiry === undefined) return false
    if (expiry <= this.now()) {
      this.entries.delete(key)
      return false
    }
    return true
  }

  keys() {
    const now = this.now()
    const keys = new Set()
    for (const [key, expiry] of this.entries) {
      if (expiry <= now) this.entries.delete(key)
      else keys.add(key)
    }
    return keys
  }

  clear() {
    this.entries.clear()
  }
}
