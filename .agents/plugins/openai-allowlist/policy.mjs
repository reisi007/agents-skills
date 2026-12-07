// Pure policy for the OpenAI allowlist plugin; no OpenCode imports so it can
// be unit-tested with `node --test`. Keep this file free of side effects.
//
// ALLOWED non-empty = whitelist: only those IDs are selectable.
// ALLOWED empty = blacklist mode: everything except DENIED is selectable.
// DENIED always wins, in both modes.
export function isSelectable(modelID, allowed, denied) {
  if (denied.has(modelID)) return false
  return allowed.size === 0 || allowed.has(modelID)
}
