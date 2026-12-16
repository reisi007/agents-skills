// Pure policy for the repo-loaded model-300k plugin. No OpenCode imports and
// no side effects: unit-testable with `node --test`. The goal is one capped
// picker alias per enabled source model whose context window exceeds the
// configured cap, with a clean (unversioned) display label.
//
// Every decision comes from config.json; every editor body only calls the
// editor passed in, so transforms stay replayable and testable offline.

// Drop the visible version/release noise from a model label. Word `latest`,
// dotted versions with an optional V prefix and standalone 3-4 digit release
// stamps go; plain family markers such as `Hy4` (no dot) survive.
export function sanitizeName(name) {
  if (typeof name !== "string") return ""
  return name
    .replace(/\blatest\b/gi, " ")
    .replace(/\bv?\d+(?:\.\d+)+\b/gi, " ")
    .replace(/\b\d{3,4}\b/g, " ")
    .replace(/\s+/g, " ")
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

// Plan the aliases. A source model must be enabled, belong to the configured
// provider, be a real catalog model (`id === modelID`, never an alias of an
// alias) and have a numeric context strictly above the cap. Two dedupe rules
// avoid duplicate picker rows: the generated ID must not
// already exist, and no capped alias may already forward to the same source
// model. Coverage is by target, never by display-name string.
export function planCappedAliases(models, config) {
  const cap = config.contextCap
  const suffix = config.aliasSuffix ?? ""
  const nameSuffix = config.nameSuffix ?? ""
  if (typeof cap !== "number" || !Number.isFinite(cap)) return []

  const providerModels = models.filter((m) => m && m.providerID === config.providerID)
  const existingIDs = new Set(providerModels.map((m) => m.id))
  // One capped alias per SOURCE model: an existing capped alias that already
  // forwards to the same model covers it. This avoids a second source of
  // truth for picker names (no name-string comparison across plugins).
  const coveredModels = new Set(
    providerModels
      .filter(
        (m) =>
          m.id !== m.modelID &&
          suffix !== "" && typeof m.id === "string" && m.id.endsWith(suffix) &&
          typeof m.limit?.context === "number" && m.limit.context <= cap,
      )
      .map((m) => m.modelID),
  )
  const nameFor = (m) => `${sanitizeName(m.name ?? m.modelID ?? m.id)}${nameSuffix}`
  const plans = []

  for (const base of models) {
    if (!base || base.providerID !== config.providerID) continue
    if (base.enabled === false) continue
    if (base.id !== base.modelID) continue
    const context = base.limit?.context
    if (typeof context !== "number" || !Number.isFinite(context) || context <= cap) continue
    const aliasID = aliasIDFor(base.id, suffix)
    if (aliasID === undefined || existingIDs.has(aliasID)) continue

    const name = nameFor(base)
    if (coveredModels.has(base.id)) continue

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

// Build the models array from the provider records, then write every planned
// alias. The alias copies the source catalog definition (capabilities, cost,
// variants, other limits) and only overlays forwarding ID, clean name, the
// capped limit and enabled state. Replaying the transform is idempotent:
// created aliases are themselves excluded by the two dedupe rules.
export function applyCappedAliases(editor, config) {
  const models = []
  for (const record of editor.list()) {
    if (!record?.models) continue
    const providerID = record.provider?.id ?? record.providerID
    for (const model of record.models.values()) {
      models.push({ ...model, providerID })
    }
  }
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
