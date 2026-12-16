// Repo-loaded, per-provider model allowlist plugin. See README.md here for
// installation, config.json semantics and verification.
import { readFileSync } from "node:fs"
import { Plugin } from "@opencode/plugin"
import {
  applyPolicy,
  applyWorkerAliases,
  compareVersions,
  createWorkerRuntime,
  nextTransition,
  nextUtcMidnight,
  parseTarget,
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
}
type FamilyConfig = { families: Record<string, FamilyRule>; quotaUrl: string }
type Config = {
  policies: Record<string, Policy>
  worker: WorkerSchedule
  familyAliases?: FamilyConfig
}
type FallbackSchedule = {
  timezone?: string
  days: number[]
  windowsUtc: [number, number][]
  minutesBefore?: number
}
type WorkerSchedule = {
  timezone: string
  minutesBefore: number
  targets: { offPeak: string; peak: string }
  limit: Cap
  variants?: Record<string, { offPeak?: string; peak?: string }>
  defaultVariant?: string
  rulesUrl: string
  ruleKey?: string
  schedule?: FallbackSchedule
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

// config.json drives the allowlist, the worker forwarding and every family
// alias. Global opencode.jsonc must NOT declare plugin-owned aliases: its
// late model transform re-applies config modelIDs after plugin transforms.
const config: Config = JSON.parse(
  readFileSync(new URL("./config.json", import.meta.url), "utf8"),
)
const reportDiagnostic = (message: string, ...rest: unknown[]) =>
  console.error(`model-allowlist: ${message}`, ...rest)

// Bounded network access; failures keep the last known state.
async function fetchJson(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error(`model rules: HTTP ${response.status}`)
  return response.json()
}

// --- Generic family latest aliases -----------------------------------------
// One stable picker alias per "providerID/family" rule. Candidates come from
// the registered provider catalog only; family/status/limits/cost are the
// catalog's own metadata. Dates are never used to order versions.
const PRERELEASE =
  /(?:^|[-_.])(?:preview|alpha|beta|rc|experimental)(?:[-_.]?\d+)*(?=$|[-_.])/i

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
      // Config and worker aliases forward to another model; they are not
      // independent versions of this family.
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

// A free route is eligible only with POSITIVE unlimited evidence from the
// same provider's tracker record. The shipped tracker has none: its free
// models are limited-time/quota-bearing (and mostly under provider `opencode`).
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

// Highest stable version wins; stable outranks any prerelease. Only a paid and
// an unlimited-free route of the SAME provider/family/version tie-break, with
// unlimited-free preferred. Ambiguity/no stable candidate keeps the last valid
// target and reports why. `last` is alias -> "provider/model".
export function selectFamilyTargets(
  candidates: Candidate[],
  config: Config,
  freeIDs: Set<string>,
  last: Targets = {},
  report: (message: string) => void = reportDiagnostic,
  knownFreeIDs: Set<string> = new Set(),
): Targets {
  const result: Targets = { ...last }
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
  }
  return result
}

// Copy the chosen catalog definition, then overlay only the rule's picker
// name, forwarding ID, cap and settings. A missing base definition leaves the
// alias untouched (fail closed); replaying a changed target starts from fresh
// catalog metadata, so no stale capabilities/variants/cost survive.
export function applyFamilyAliases(
  editor: ProviderEditor,
  config: Config,
  targets: Targets,
  report: (message: string) => void = reportDiagnostic,
) {
  const families = config.familyAliases?.families ?? {}
  for (const [key, rule] of Object.entries(families)) {
    if (rule.disabled) {
      report(`${key}: disabled by config, no alias written`)
      continue
    }
    const target = targets[rule.alias]
    if (!target) continue
    const { providerID, modelID } = parseTarget(target)
    const base = editor.get(providerID)?.models?.get(modelID)
    if (!base || base.id !== base.modelID) {
      report(`${key}: target ${target} is not in the provider catalog, no alias written`)
      continue
    }
    editor.models.update(providerID, rule.alias, (draft) => {
      Object.assign(draft, structuredClone(base))
      // The alias itself is always selectable, even if its template was
      // hidden by an earlier model transform.
      draft.enabled = true
      draft.name = rule.name
      draft.modelID = modelID
      if (rule.limit) {
        const limit = { ...draft.limit }
        for (const [key, cap] of Object.entries(rule.limit)) {
          const current = limit[key]
          limit[key] = typeof current === "number" ? Math.min(current, cap) : cap
        }
        draft.limit = limit
      }
      if (rule.settings) draft.settings = { ...draft.settings, ...rule.settings }
    })
  }
}

// Failed/unusable documents keep the last known free-quota evidence.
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
  id: "model-allowlist",
  async setup(ctx) {
    await ctx.model.transform((editor) => {
      applyPolicy(editor, config)
    })

    // Fetch once before installing aliases so replayable transforms see the
    // current targets. No rule and no fallback means no worker switch.
    const runtime = createWorkerRuntime({ config, fetchJson })
    await runtime.refresh()
    let currentTarget = runtime.target

    // The quota document is the same bounded tracker fetch as the worker rule
    // by default; a different configured URL is read separately.
    const families = createFamilyRuntime(config)
    const quotaUrl = config.familyAliases?.quotaUrl
    families.refresh(runtime.document)
    if (quotaUrl && quotaUrl !== config.worker.rulesUrl) {
      try {
        families.refresh(await fetchJson(quotaUrl))
      } catch (error) {
        reportDiagnostic("family quota refresh failed, keeping last evidence", error)
      }
    }
    const familyState = { targets: {} as Targets }
    const recompute = (candidates: Candidate[]) => {
      familyState.targets = selectFamilyTargets(
        candidates, config, families.freeIDs, familyState.targets,
        reportDiagnostic, families.knownFreeIDs,
      )
    }

    // Plugin-owned aliases: config-declared aliases are re-applied by the
    // config overlay after transforms and would pin their modelID.
    await ctx.provider.transform((editor) => {
      applyWorkerAliases(editor, config, currentTarget)
      recompute(familyCandidates(editor as ProviderEditor, config.familyAliases?.families))
      applyFamilyAliases(editor as ProviderEditor, config, familyState.targets)
    })

    // Refresh the registered provider catalog at each scheduled wake: family
    // versions come from that catalog, not the quota document. Wakes follow
    // worker-rule boundaries (at most daily), never a per-minute poll. Model
    // listing reloads only when a forwarding target changes.
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const scheduleNextWake = () => {
      if (disposed) return
      const now = new Date()
      const wakeAt = nextTransition(now, runtime.schedule) ?? nextUtcMidnight(now)
      const delay = Math.min(
        Math.max(wakeAt.getTime() - now.getTime() + 1_000, 1_000),
        86_400_000,
      )
      timer = setTimeout(() => wakeOnce(), delay)
    }
    const wakeOnce = async () => {
      const previousWorkerTarget = currentTarget
      const previousFamilyTargets = { ...familyState.targets }
      try {
        const { target } = await runtime.refresh()
        const workerChanged = target !== previousWorkerTarget
        families.refresh(runtime.document)
        if (quotaUrl && quotaUrl !== config.worker.rulesUrl) {
          try {
            families.refresh(await fetchJson(quotaUrl))
          } catch (error) {
            reportDiagnostic("family quota refresh failed, keeping last evidence", error)
          }
        }
        currentTarget = target
        // provider.reload refreshes the registered catalog and replays the
        // transform above, which recomputes family targets from fresh models.
        await ctx.provider.reload()
        const familyChanged = Object.keys(familyState.targets).some(
          (alias) => familyState.targets[alias] !== previousFamilyTargets[alias],
        )
        if (workerChanged || familyChanged) await ctx.model.reload()
      } catch (error) {
        // Keep a worker transition retryable if the provider reload failed.
        currentTarget = previousWorkerTarget
        console.error("model-allowlist: worker refresh/reload failed", error)
      } finally {
        scheduleNextWake()
      }
    }
    scheduleNextWake()

    return () => {
      disposed = true
      clearTimeout(timer)
    }
  },
})
