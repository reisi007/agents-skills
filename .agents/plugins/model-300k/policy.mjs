// Pure policy for the repo-loaded model-300k plugin. No OpenCode imports and
// no side effects: unit-testable with `node --test`. The goal is one capped
// picker alias per enabled source model of each configured provider whose
// context window exceeds the configured cap, with a clean (unversioned)
// display label.
//
// Every decision comes from config.json; every editor body only calls the
// editor passed in, so transforms stay replayable and testable offline.

// `Contributor` in a name or ID is a strong training-data signal: it must stay
// visible in the picker. Keep it explicit instead of relying on no cleanup
// rule happening to match it.
const CONTRIBUTOR = /\bcontributor\b/i

// Some catalog names drop the marker while the model ID still carries it
// (e.g. `iceman-contributor-free` shows up as `Iceman Free`). Restore it
// before the tier word so `Free` stays last.
function withContributorMarker(name, id) {
  if (CONTRIBUTOR.test(name)) return name
  if (typeof id !== "string" || !CONTRIBUTOR.test(id)) return name
  if (/\bfree\b/i.test(name)) return name.replace(/\bfree\b/i, "Contributor Free")
  return name ? `${name} Contributor` : "Contributor"
}

// Drop visible version/release noise: `latest`, dotted or standalone numeric
// versions (`V4.1`, `GPT-5`), release stamps and compact family tokens (`Hy4`).
// One-letter identity names such as `o3` survive because their digit is attached.
// Tier/safety words and `Worker` are protected. `Contributor` is preserved and
// restored from the ID when the catalog name omits it; the ID is never shown.
export function sanitizeName(name, id) {
  if (typeof name !== "string") return ""
  return withContributorMarker(name, id)
    .replace(/\blatest\b/gi, " ")
    .replace(/\bv?\d+(?:\.\d+)+\b/gi, " ")
    .replace(/\b[vV]?\d+\b/g, " ")
    .replace(/\b([A-Za-z]{2,})\d+\b/g, (token, word) =>
      /^(?:free|contributor|worker)$/i.test(word) ? token : word)
    .replace(/\bhy\s+flash\b/gi, "Hy Flash")
    .replace(/\s*\(\d+(?:\.\d+)?[kM]\)\s*$/i, " ")
    .replace(/\s+/g, " ")
    .replace(/\s*-\s*/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[\s-]+|[\s-]+$/g, "")
    .trim()
}

// Never produce a double suffix (`hy4-flash-300k-300k`).
export function aliasIDFor(modelID, suffix) {
  if (typeof modelID !== "string" || !modelID) return undefined
  if (suffix && modelID.endsWith(suffix)) return undefined
  return `${modelID}${suffix}`
}

// Plan the aliases. A source model must be enabled, belong to a configured
// provider, be a real catalog model (`id === modelID`, never an alias of an
// alias) and have a numeric context strictly above the cap. Two per-provider
// dedupe rules avoid duplicate picker rows: the generated ID must not
// already exist in that provider, and no capped alias of that provider may
// already forward to the same source model. Coverage is by target within a
// provider, never by display-name string.
export function planCappedAliases(models, config) {
  const cap = config.contextCap
  const suffix = config.aliasSuffix ?? ""
  const nameSuffix = config.nameSuffix ?? ""
  if (typeof cap !== "number" || !Number.isFinite(cap)) return []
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
  // provider never suppresses a same-ID model in another provider. The
  // generic dynamic `worker-300k` alias (its target changes with peak rules)
  // is not a static per-model cap alias and must not suppress one such as
  // `hy4-flash-300k`.
  const coveredModels = new Map()
  for (const [providerID, providerModels] of modelsByProvider) {
    existingIDs.set(providerID, new Set(providerModels.map((m) => m.id)))
    coveredModels.set(
      providerID,
      new Set(
        providerModels
          .filter(
            (m) =>
              m.id !== m.modelID &&
              m.id !== "worker-300k" &&
              suffix !== "" && typeof m.id === "string" && m.id.endsWith(suffix) &&
              typeof m.limit?.context === "number" && m.limit.context <= cap,
          )
          .map((m) => m.modelID),
      ),
    )
  }
  const nameFor = (m) =>
    `${sanitizeName(m.name ?? m.modelID ?? m.id, m.id ?? m.modelID)}${nameSuffix}`
  const plans = []

  for (const base of models) {
    if (!base || !providerIDs.has(base.providerID)) continue
    if (base.enabled === false) continue
    if (base.id !== base.modelID) continue
    const context = base.limit?.context
    if (typeof context !== "number" || !Number.isFinite(context) || context <= cap) continue
    const aliasID = aliasIDFor(base.id, suffix)
    if (aliasID === undefined || existingIDs.get(base.providerID).has(aliasID)) continue

    const name = nameFor(base)
    if (coveredModels.get(base.providerID).has(base.id)) continue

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

// Human-readable context window suffix: 1048576 -> "1M", 4194304 -> "4M",
// 300000 -> "300k", 262144 -> "262k", 999 -> "999"; non-positive/non-number
// input has no marker.
export function formatWindow(context) {
  if (typeof context !== "number" || !Number.isFinite(context) || context <= 0)
    return undefined
  if (context < 1000) return String(context)
  if (context % 1048576 === 0) return `${context / 1048576}M`
  if (context % 1000000 === 0) return `${context / 1000000}M`
  if (context % 1000 === 0) return `${context / 1000}k`
  return `${Math.round(context / 1000)}k`
}

// Flatten the provider records into one models array tagged with providerID.
function readProviderModels(editor) {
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

// Plan display-only label normalization for enabled real catalog originals of
// the configured providers: `<sanitized name> (<actual context window>)`.
// Aliases (id !== modelID), disabled models and models without a numeric
// context are untouched. Planner output equals the current name once applied,
// so replay is idempotent.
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

// Build the models array from the provider records, then write every planned
// alias. The alias copies the source catalog definition (capabilities, cost,
// variants, other limits) and only overlays forwarding ID, clean name, the
// capped limit and enabled state. Replaying the transform is idempotent:
// created aliases are themselves excluded by the two dedupe rules.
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
