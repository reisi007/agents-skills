import { Plugin } from "@opencode/plugin"
import { createAccessRuntime } from "./access.mjs"
import {
  applyPolicy,
  applyCappedAliases, applyLabelRenames, aliasPermitted, capMarker,
  loadModelConfig, readBundledConfig, resolveModelConfig,
  compareVersions,
  parseTarget,
  PRERELEASE,
  shouldHideFamilyModel,
  versionTuple,
} from "./policy.mjs"

type Cap = { context?: number; input?: number }
type Policy = { enabled: string[]; disabled: string[]; limits: Record<string, Cap> }
type FamilyRule = {
  alias: string
  name: string
  versionPattern: string
  limit?: Cap
  settings?: Record<string, unknown>
  disabled?: boolean
  sharedContextCap?: boolean
}
type FamilyConfig = { families: Record<string, FamilyRule>; quotaUrl?: string; rulesUrl?: string }
type Config = {
  modules?: { allowlist: boolean; aliases: boolean; access?: boolean }
  accessRules?: unknown[]
  contextCap?: number
  providerIDs?: string[]
  aliasSuffix?: string
  nameSuffix?: string
  policies: Record<string, Policy>
  familyAliases?: FamilyConfig
}
type CatalogModel = {
  id: string
  modelID: string
  providerID: string
  family?: string
  status?: string
  enabled?: boolean
  type?: string
  [key: string]: unknown
}
type ProviderRecord = {
  provider?: { id: string }
  providerID?: string
  models?: Map<string, CatalogModel>
}
type ProviderEditor = {
  list(): readonly ProviderRecord[]
  get(providerID: string): ProviderRecord | undefined
  models: {
    update(providerID: string, modelID: string, mutate: (draft: any) => void): void
  }
}
type Candidate = {
  providerID: string
  family: string
  alias: string
  model: CatalogModel
  version: number[]
  rank: number
}
type Targets = Record<string, string>
const resolvedAliases = new WeakMap<Targets, Set<string>>()

const reportDiagnostic = (message: string, ...rest: unknown[]) =>
  console.error(`model-policy: ${message}`, ...rest)

async function fetchJson(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error(`model quota: HTTP ${response.status}`)
  return response.json()
}

function releaseRank(
  model: CatalogModel,
  label: string,
  report: (message: string) => void,
): number | undefined {
  const status = model.status?.toLowerCase()
  if (status === "deprecated") return undefined
  const stable = ["active", "stable", "final"].includes(status ?? "")
  const prerelease = ["preview", "alpha", "beta", "rc", "experimental"].includes(status ?? "")
  if (!stable && !prerelease) {
    report(`${label}: unknown status ${model.status}`)
    return undefined
  }
  return stable && !PRERELEASE.test(model.id) ? 1 : 0
}

export function familyCandidates(
  editor: ProviderEditor,
  families: Record<string, FamilyRule> | undefined,
  report: (message: string) => void = reportDiagnostic,
): Candidate[] {
  const out: Candidate[] = []
  const available = new Set(
    editor.list().map((p) => p.provider?.id ?? p.providerID),
  )

  for (const [key, rule] of Object.entries(families ?? {})) {
    const slash = key.indexOf("/")
    const providerID = key.slice(0, slash)
    const family = key.slice(slash + 1)
    if (!providerID || !family || !available.has(providerID)) continue
    const record = editor.get(providerID)
    if (!record?.models) continue
    for (const model of record.models.values()) {
      if (model.providerID !== providerID || model.family !== family) continue
      // Aliases forward to another model; they are not family versions.
      if (model.id !== model.modelID || model.enabled === false) continue
      if (model.type && model.type !== "chat") continue
      const label = `${key}/${model.id}`
      const rank = releaseRank(model, label, report)
      if (rank === undefined) continue
      const version = versionTuple(rule.versionPattern, model.id)
      if (!version) {
        report(`${label}: unversioned or unusable candidate, skipped`)
        continue
      }
      out.push({ providerID, family, alias: rule.alias, model, version, rank })
    }
  }
  return out
}

export function freeModelEvidence(
  document: any,
  families: Record<string, FamilyRule> | undefined,
): { known: Set<string>; unlimited: Set<string> } {
  const known = new Set<string>()
  const unlimited = new Set<string>()
  const free = document?.freeModels
  if (!Array.isArray(free)) return { known, unlimited }
  const providers = new Set(
    Object.keys(families ?? {}).map((key) => key.slice(0, key.indexOf("/"))),
  )
  for (const item of free) {
    const full = item?.fullId
    if (typeof full !== "string") continue
    const slash = full.indexOf("/")
    if (slash <= 0 || !providers.has(full.slice(0, slash))) continue
    const id = `${full.slice(0, slash)}/${item?.id ?? full.slice(slash + 1)}`
    known.add(id)
    if (item?.unlimited === true || item?.quota === "unlimited") unlimited.add(id)
  }
  return { known, unlimited }
}

export function selectFamilyTargets(
  candidates: Candidate[],
  config: Config,
  freeIDs: Set<string>,
  last: Targets = {},
  report: (message: string) => void = reportDiagnostic,
  knownFreeIDs: Set<string> = new Set(),
): Targets {
  const result: Targets = { ...last }
  const resolved = new Set<string>()
  const families = config.familyAliases?.families ?? {}
  for (const [key, rule] of Object.entries(families)) {
    if (rule.disabled) continue
    const slash = key.indexOf("/")
    const providerID = key.slice(0, slash)
    const family = key.slice(slash + 1)
    const pool = candidates.filter(
      (c) => c.providerID === providerID && c.family === family && c.alias === rule.alias,
    )
    if (!pool.length) {
      report(`${key}: no registered catalog candidate, keeping last target`)
      continue
    }
    const idFor = (c: Candidate) => `${c.providerID}/${c.model.id}`
    const verified = (c: Candidate) => freeIDs.has(idFor(c))
    const isFree = (c: Candidate) =>
      c.model.id.endsWith("-free") || knownFreeIDs.has(idFor(c)) || verified(c)
    for (const c of pool.filter(isFree)) {
      if (!verified(c))
        report(`${key}/${c.model.id}: free quota not positively verified, excluded`)
    }
    // Unknown/limited Free routes never enter the ranking at all.
    const eligible = pool.filter((c) => !isFree(c) || verified(c))
    const stable = eligible.filter((c) => c.rank === 1)
    if (!stable.length) {
      report(`${key}: no stable candidate (prereleases are not auto-selected), keeping last target`)
      continue
    }
    let best = stable[0].version
    for (const c of stable) if (compareVersions(c.version, best) > 0) best = c.version
    let top = stable.filter((c) => compareVersions(c.version, best) === 0)
    const free = top.filter(verified)
    if (free.length) top = free
    if (top.length !== 1) {
      report(`${key}: ambiguous top version, keeping last target`)
      continue
    }
    result[rule.alias] = `${providerID}/${top[0].model.id}`
    resolved.add(rule.alias)
  }
  resolvedAliases.set(result, resolved)
  return result
}

export function applyFamilyAliases(
  editor: ProviderEditor,
  config: Config,
  targets: Targets,
  report: (message: string) => void = reportDiagnostic,
) {
  const written = new Set<string>()
  const families = config.familyAliases?.families ?? {}
  for (const [key, rule] of Object.entries(families)) {
    if (rule.disabled) {
      report(`${key}: disabled by config, no alias written`)
      continue
    }
    const target = targets[rule.alias]
    if (!target) continue
    const { providerID, modelID } = parseTarget(target)
    if (!aliasPermitted(config, providerID, modelID, rule.alias)) continue
    const base = editor.get(providerID)?.models?.get(modelID)
    if (!base || base.id !== base.modelID) {
      report(`${key}: target ${target} is not in the provider catalog, no alias written`)
      continue
    }
    const nativeContext = (base.limit as Cap | undefined)?.context
    if (rule.limit?.context !== undefined &&
        (!Number.isSafeInteger(nativeContext) || nativeContext! <= 0)) {
      report(`${key}: target has no valid native context, no capped alias written`)
      continue
    }
    editor.models.update(providerID, rule.alias, (draft) => {
      Object.assign(draft, structuredClone(base))
      // The alias stays selectable even if its template was hidden earlier.
      draft.enabled = true
      draft.name = rule.limit?.context !== undefined && nativeContext! < rule.limit.context
        ? rule.name.replace(/\s*\([^()]*\)$/, ` (${capMarker(nativeContext!)})`)
        : rule.name
      draft.modelID = modelID
      if (rule.limit) {
        const limit = { ...draft.limit }
        for (const [key, cap] of Object.entries(rule.limit)) {
          const current = limit[key]
          if (Number.isSafeInteger(current) && current > 0) limit[key] = Math.min(current, cap)
        }
        draft.limit = limit
      }
      if (rule.settings) draft.settings = { ...draft.settings, ...rule.settings }
    })
    written.add(rule.alias)
  }
  return written
}

export function applyFamilyVisibility(editor: ProviderEditor, config: Config,
  targets: Targets, written: Set<string>) {
  const resolved = resolvedAliases.get(targets)
  for (const [key, rule] of Object.entries(config.familyAliases?.families ?? {})) {
    if (!written.has(rule.alias) || !resolved?.has(rule.alias)) continue
    const { providerID, modelID } = parseTarget(targets[rule.alias])
    const family = key.slice(key.indexOf("/") + 1)
    const targetVersion = versionTuple(rule.versionPattern, modelID)
    if (!targetVersion) continue
    for (const model of editor.get(providerID)?.models?.values() ?? []) {
      if (model.id !== model.modelID || model.providerID !== providerID) continue
      if (model.family !== family || model.enabled === false) continue
      if (model.type && model.type !== "chat") continue
      if (shouldHideFamilyModel(model, rule.versionPattern, targetVersion))
        editor.models.update(providerID, model.id, (draft) => {
          draft.enabled = false
        })
    }
  }
}

export function createFamilyRuntime(config: Config) {
  let free = new Set<string>()
  let knownFree = new Set<string>()
  return {
    get freeIDs() { return free },
    get knownFreeIDs() { return knownFree },
    refresh(document: any) {
      if (document === undefined || document === null) return free
      const evidence = freeModelEvidence(document, config.familyAliases?.families)
      free = evidence.unlimited
      knownFree = evidence.known
      return free
    },
  }
}

export default Plugin.define({
  id: "model-policy",
  async setup(ctx) {
    let config: Config
    try {
      config = loadModelConfig()
    } catch (error) {
      // Invalid external settings must not grant an uncapped OpenAI fallback.
      reportDiagnostic("configuration rejected; denying all models, no aliases", error)
      config = resolveModelConfig(readBundledConfig(), { modules: { aliases: false, allowlist: true, access: true }, accessRules: [{ effect: "deny", pattern: "*" }] })
    }
    const { allowlist, aliases, access } = config.modules!
    if (!allowlist && !aliases && !access) return
    const accessRuntime = access ? createAccessRuntime(config.accessRules, ctx.location?.project?.id, aliases, ctx.location?.directory) : undefined
    const ownedAliases = new Set<string>()
    if (allowlist) await ctx.model.transform((editor) => applyPolicy(editor, config, ownedAliases))
    if (accessRuntime) {
      await ctx.model.transform((editor) => accessRuntime.filter(editor))
      if (ctx.session?.hook) await accessRuntime.install(ctx)
      else reportDiagnostic("session hooks unavailable; access filtering is catalog-only")
    }

    const families = createFamilyRuntime(config)
    if (aliases) {
      const quotaUrl = config.familyAliases?.quotaUrl
      const rulesUrl = config.familyAliases?.rulesUrl ?? (config as any)?.worker?.rulesUrl
      // Only the quota-specific evidence is used when the URLs differ (#69).
      const url = quotaUrl ?? rulesUrl
      if (url) {
        try {
          families.refresh(await fetchJson(url))
        } catch (error) {
          reportDiagnostic("family quota refresh failed, keeping last evidence", error)
        }
      }
    }
    const familyState = { targets: {} as Targets }
    if (!aliases) return
    await ctx.provider.transform((editor) => {
      try {
        const provider = editor as ProviderEditor
        accessRuntime?.capture(provider)
        // Select against the native catalog before the whitelist hides sources
        // (OpenAI's configured 272k aliases forward to those hidden sources).
        if (aliases) {
          const candidates = familyCandidates(provider, config.familyAliases?.families)
            .filter(c => aliasPermitted(config, c.providerID, c.model.id, c.alias) &&
              (!accessRuntime || accessRuntime.permits(c.model)))
          familyState.targets = selectFamilyTargets(candidates, config,
            families.freeIDs, familyState.targets, reportDiagnostic, families.knownFreeIDs)
        }
        // Candidate/alias permission decisions are made before any
        // materialization. Final provider-independent visibility/caps use
        // the model hook, so native family sources never disappear from
        // this provider catalog due to our whitelist, even on replay.
        const written = applyFamilyAliases(provider, config, familyState.targets)
        for (const alias of written) {
          const { providerID } = parseTarget(familyState.targets[alias])
          ownedAliases.add(`${providerID}/${alias}`)
        }
        if (allowlist) applyFamilyVisibility(provider, config, familyState.targets, written)
        applyLabelRenames(provider, config)
        for (const plan of applyCappedAliases(provider, config))
          ownedAliases.add(`${plan.providerID}/${plan.id}`)
      } catch (error) {
        reportDiagnostic("provider transform failed", error)
      }
    })
  },
})
