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
