import { resolveAccessRules } from "./access.mjs"

import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"

// Derive an exact identifier; rounded display windows must never collide.
export function capMarker(cap) {
  return cap % 1000 === 0 ? `${cap / 1000}k` : String(cap)
}

function validateRawConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("context cap config must be a JSON object")
  for (const key of Object.keys(raw))
    if (key !== "contextCap" && key !== "providerIDs")
      throw new Error(`unknown context cap setting: ${key}`)
  if (Object.hasOwn(raw, "contextCap") &&
      (!Number.isSafeInteger(raw.contextCap) || raw.contextCap <= 0))
    throw new Error("contextCap must be a positive safe integer in tokens")
  if (Object.hasOwn(raw, "providerIDs") &&
      (!Array.isArray(raw.providerIDs) || raw.providerIDs.some((id) =>
        typeof id !== "string" || !id || id.trim() !== id) ||
       new Set(raw.providerIDs).size !== raw.providerIDs.length))
    throw new Error("providerIDs must be an array of unique nonempty provider IDs")
}

export function resolveContextCapConfig(defaults, overrides = {}) {
  validateRawConfig(defaults)
  validateRawConfig(overrides)
  if (!Object.hasOwn(defaults, "contextCap") || !Object.hasOwn(defaults, "providerIDs"))
    throw new Error("bundled config requires contextCap and providerIDs")
  const config = { ...defaults, ...overrides }
  const marker = capMarker(config.contextCap)
  return { ...config, providerIDs: [...config.providerIDs],
    aliasSuffix: `-${marker}`, nameSuffix: ` (${marker})` }
}

// One machine/user-level config independent of the installed plugin folder.
// An explicit missing/invalid file fails closed; only an absent optional file
// uses defaults. No project-directory lookup or writes.
export function loadModelConfig({ env = process.env, home = homedir() } = {}) {
  const defaults = readBundledConfig()
  const explicit = env.OPENCODE_MODEL_POLICY_CONFIG
  if (explicit !== undefined && !isAbsolute(explicit))
    throw new Error("OPENCODE_MODEL_POLICY_CONFIG must be an absolute path")
  const configHome = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME : join(home, ".config")
  const path = explicit ?? join(configHome, "opencode", "model-policy.json")
  let overrides
  try {
    overrides = JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    if (explicit === undefined && error.code === "ENOENT")
      return resolveModelConfig(defaults)
    throw new Error(`cannot read context cap config: ${error.code ?? "invalid JSON"}`)
  }
  return resolveModelConfig(defaults, overrides)
}

export function resolveFamilyContextCaps(config, contextConfig) {
  if (!config.familyAliases) return config
  const families = Object.fromEntries(
    Object.entries(config.familyAliases.families ?? {}).flatMap(([key, rule]) => {
      if (!rule.sharedContextCap) return [[key, rule]]
      if (!contextConfig?.providerIDs.includes(key.slice(0, key.indexOf("/")))) return []
      return [[key, { ...rule,
        alias: rule.alias + contextConfig.aliasSuffix,
        name: rule.name + contextConfig.nameSuffix,
        limit: { ...rule.limit, context: contextConfig.contextCap },
      }]]
    }),
  )
  return { ...config, familyAliases: { ...config.familyAliases, families } }
}

const CONTRIBUTOR = /\bcontributor\b/i

function withContributorMarker(name, id) {
  if (CONTRIBUTOR.test(name)) return name
  if (typeof id !== "string" || !CONTRIBUTOR.test(id)) return name
  if (/\bfree\b/i.test(name)) return name.replace(/\bfree\b/i, "Contributor Free")
  return name ? `${name} Contributor` : "Contributor"
}

export function sanitizeName(name, id) {
  if (typeof name !== "string") return ""
  return withContributorMarker(name, id)
    .replace(/\s*\(\d+(?:\.\d+)?[kM]?\)\s*$/i, " ")
    .replace(/\blatest\b/gi, " ")
    .replace(/\b([A-Za-z]{2,})v?\d+(?:\.\d+)*\b/gi, "$1")
    .replace(/\bv?\d+(?:\.\d+)+\b/gi, " ")
    .replace(/\b[vV]?\d+\b/g, " ")
    .replace(/\b([A-Za-z]{2,})\d+\b/g, (token, word) =>
      /^(?:free|contributor)$/i.test(word) ? token : word)
    .replace(/\bhy[\s.]*flash\b/gi, "Hy Flash")
    .replace(/\s+/g, " ")
    .replace(/\s*-\s*/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[\s-]+|[\s-]+$/g, "")
    .trim()
}

export function aliasIDFor(modelID, suffix) {
  if (typeof modelID !== "string" || !modelID) return undefined
  if (suffix && modelID.endsWith(suffix)) return undefined
  return `${modelID}${suffix}`
}

export function planCappedAliases(models, config) {
  const cap = config.contextCap
  const suffix = config.aliasSuffix ?? ""
  const nameSuffix = config.nameSuffix ?? ""
  if (!Number.isSafeInteger(cap) || cap <= 0 || !suffix || !nameSuffix) return []
  const providerIDs = new Set(config.providerIDs ?? [])
  if (providerIDs.size === 0) return []

  const modelsByProvider = new Map([...providerIDs].map((providerID) => [providerID, []]))
  for (const m of models) {
    if (m && providerIDs.has(m.providerID)) modelsByProvider.get(m.providerID).push(m)
  }
  const existingIDs = new Map()
  // One capped alias per SOURCE model per provider: an existing capped alias
  // that already forwards to the same model in the same provider covers it.
  // This avoids a second source of truth for picker names (no name-string
  // comparison across plugins). Dedupe is per provider, so an alias in one
  // provider never suppresses a same-ID model in another provider.
  const coveredModels = new Map()
  for (const [providerID, providerModels] of modelsByProvider) {
    existingIDs.set(providerID, new Set(providerModels.map((m) => m.id)))
    const coverage = new Map()
    for (const m of providerModels) {
      if (m.id === m.modelID || m.enabled === false || !suffix ||
          typeof m.id !== "string" || !m.id.endsWith(suffix) ||
          !Number.isSafeInteger(m.limit?.context) || m.limit.context <= 0 ||
          !aliasPermitted(config, providerID, m.modelID, m.id)) continue
      const effective = effectiveContext(config, providerID, m.id, m.limit.context)
      if (!coverage.has(m.modelID)) coverage.set(m.modelID, new Set())
      coverage.get(m.modelID).add(effective)
    }
    coveredModels.set(providerID, coverage)
  }
  const nameFor = (m) =>
    `${sanitizeName(m.name ?? m.modelID ?? m.id, m.id ?? m.modelID)}${nameSuffix}`
  const plans = []

  for (const base of models) {
    if (!base || !providerIDs.has(base.providerID)) continue
    if (base.enabled === false) continue
    if (base.id !== base.modelID) continue
    const context = base.limit?.context
    if (!Number.isSafeInteger(context) || context <= cap) continue
    const aliasID = aliasIDFor(base.id, suffix)
    if (aliasID === undefined || existingIDs.get(base.providerID).has(aliasID)) continue
    if (!aliasPermitted(config, base.providerID, base.id, aliasID)) continue

    const name = nameFor(base)
    const effective = effectiveContext(config, base.providerID, aliasID, cap)
    if (coveredModels.get(base.providerID).get(base.id)?.has(effective)) continue

    plans.push({
      providerID: base.providerID,
      id: aliasID,
      modelID: base.modelID,
      name,
      limit: { ...base.limit, context: cap },
    })
  }
  return plans
}

export function formatWindow(context) {
  if (typeof context !== "number" || !Number.isFinite(context) || context <= 0)
    return undefined
  if (context < 1000) return String(context)
  if (context % 1048576 === 0) return `${context / 1048576}M`
  if (context % 1000000 === 0) return `${context / 1000000}M`
  if (context % 1000 === 0) return `${context / 1000}k`
  return `${Math.round(context / 1000)}k`
}

export function readProviderModels(editor) {
  const models = []
  for (const record of editor.list()) {
    if (!record?.models) continue
    const providerID = record.provider?.id ?? record.providerID
    for (const model of record.models.values()) {
      models.push({ ...model, providerID })
    }
  }
  return models
}

export function planLabelRenames(models, config) {
  const providerIDs = new Set(config.providerIDs ?? [])
  if (providerIDs.size === 0) return []
  const plans = []
  for (const model of models) {
    if (!model) continue
    if (!providerIDs.has(model.providerID)) continue
    if (model.enabled === false) continue
    if (model.id !== model.modelID) continue
    const window = formatWindow(model.limit?.context)
    if (window === undefined) continue
    const base = sanitizeName(
      model.name ?? model.modelID ?? model.id,
      model.id ?? model.modelID,
    )
    if (!base) continue
    const name = `${base} (${window})`
    if (name === model.name) continue
    plans.push({ providerID: model.providerID, id: model.id, name })
  }
  return plans
}

export function applyLabelRenames(editor, config) {
  const plans = planLabelRenames(readProviderModels(editor), config)
  for (const plan of plans) {
    editor.models.update(plan.providerID, plan.id, (draft) => {
      draft.name = plan.name
    })
  }
  return plans
}

export function applyCappedAliases(editor, config) {
  const models = readProviderModels(editor)
  const plans = planCappedAliases(models, config)
  for (const plan of plans) {
    const base = editor.get(plan.providerID)?.models?.get(plan.modelID)
    editor.models.update(plan.providerID, plan.id, (draft) => {
      if (base) Object.assign(draft, structuredClone(base))
      draft.modelID = plan.modelID
      draft.name = plan.name
      draft.limit = plan.limit
      draft.enabled = true
    })
  }
  return plans
}

export function isSelectable(modelID, enabled, denied) {
  if (denied.has(modelID)) return false
  return enabled.size === 0 || enabled.has(modelID)
}

export function capFor(modelID, limits) {
  if (!limits || !Object.hasOwn(limits, modelID)) return undefined
  return limits[modelID]
}

export function applyPolicy(editor, config, ownedAliases = new Set()) {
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
      if (ownedAliases.has(`${model.providerID}/${model.id}`) && cap.context !== undefined &&
          Number.isSafeInteger(draft.limit?.context) && draft.limit.context > 0 && typeof draft.name === "string")
        draft.name = draft.name.replace(/\s*\(\d+(?:[kM])?\)$/, ` (${capMarker(draft.limit.context)})`)
      if (cap.input !== undefined && typeof draft.limit?.input === "number")
        draft.limit.input = Math.min(draft.limit.input, cap.input)
      if (enabled.has(model.id)) draft.enabled = true
    })
  }
}

export function parseTarget(target) {
  if (typeof target !== "string") throw new Error(`Invalid target: ${target}`)
  const slash = target.indexOf("/")
  if (slash <= 0 || slash === target.length - 1)
    throw new Error(`Invalid target: ${target}`)
  return { providerID: target.slice(0, slash), modelID: target.slice(slash + 1) }
}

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

// The external file may override the module booleans, cap, provider filter
// and replace the optional per-provider policy map. Family patterns remain
// versioned. Reject typos and malformed policy shape before transforming.
const own = (value, key) => Object.hasOwn(value, key)
const object = value => value !== null && typeof value === "object" && !Array.isArray(value)

export function readBundledConfig() {
  return JSON.parse(readFileSync(new URL("./config.json", import.meta.url), "utf8"))
}

function validatePolicies(policies) {
  if (!object(policies)) throw new Error("policies must be an object")
  for (const policy of Object.values(policies)) {
    if (!object(policy) || Object.keys(policy).some(k => !["enabled", "disabled", "limits"].includes(k)) ||
        !Array.isArray(policy.enabled) || !Array.isArray(policy.disabled) ||
        [...policy.enabled, ...policy.disabled].some(id => typeof id !== "string" || !id) ||
        !object(policy.limits)) throw new Error("invalid provider policy")
    for (const caps of Object.values(policy.limits)) {
      if (!object(caps) || Object.entries(caps).some(([k, v]) =>
        !["context", "input"].includes(k) || !Number.isSafeInteger(v) || v <= 0))
        throw new Error("invalid provider policy limit")
    }
  }
}

export function resolveModelConfig(defaults, overrides = {}) {
  if (!object(overrides) || Object.keys(overrides).some(k =>
    !["contextCap", "providerIDs", "modules", "policies", "accessRules"].includes(k)))
    throw new Error("unknown or invalid model policy setting")
  const context = resolveContextCapConfig(
    { contextCap: defaults.contextCap, providerIDs: defaults.providerIDs },
    Object.fromEntries(Object.entries(overrides).filter(([k]) => ["contextCap", "providerIDs"].includes(k))),
  )
  const switches = own(overrides, "modules") ? overrides.modules : {}
  if (!object(switches) || Object.entries(switches).some(([k, v]) =>
    !["allowlist", "aliases", "access"].includes(k) || typeof v !== "boolean"))
    throw new Error("modules only accepts boolean allowlist, aliases and access")
  const modules = { ...defaults.modules, ...switches }
  const policies = own(overrides, "policies") ? overrides.policies : defaults.policies
  validatePolicies(policies)
  const accessRules = resolveAccessRules(own(overrides, "accessRules") ? overrides.accessRules : defaults.accessRules ?? [])
  const config = { ...defaults, ...context, modules, accessRules, policies: modules.allowlist ? policies : {} }
  return resolveFamilyContextCaps(config, modules.aliases ? context : undefined)
}

export function aliasPermitted(config, providerID, sourceID, aliasID) {
  const policies = config.policies ?? {}
  if (!own(policies, providerID)) return true
  const policy = policies[providerID]
  const denied = new Set(policy.disabled)
  return !denied.has(sourceID) && isSelectable(aliasID, new Set(policy.enabled), denied)
}

function effectiveContext(config, providerID, id, context) {
  const policies = config.policies ?? {}
  if (!Object.hasOwn(policies, providerID)) return context
  const limit = capFor(id, policies[providerID].limits)?.context
  return Number.isSafeInteger(limit) && limit > 0 ? Math.min(context, limit) : context
}
