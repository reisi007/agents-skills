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

// "provider/model" -> { providerID, modelID }. Fail closed on bad config.
export function parseTarget(target) {
  if (typeof target !== "string") throw new Error(`Invalid target: ${target}`)
  const slash = target.indexOf("/")
  if (slash <= 0 || slash === target.length - 1)
    throw new Error(`Invalid target: ${target}`)
  return { providerID: target.slice(0, slash), modelID: target.slice(slash + 1) }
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
