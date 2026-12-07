// Copy to ~/.config/opencode/plugins/openai-allowlist.ts on every device.
// Direct .ts files in that directory are discovered automatically; no `plugins`
// entry in opencode.jsonc is needed. Restart the service after copying:
//   opencode service restart
// Verify: opencode plugin list  +  opencode api get /api/model
import { Plugin } from "@opencode/plugin"

const PROVIDER = "openai"

// Whitelist mode: only these alias IDs stay selectable; every other model —
// including models published later — is disabled (fail-closed).
// Empty ALLOWED = blacklist mode: everything except DENIED stays selectable.
const ALLOWED = new Set(["luna-latest-272", "terra-latest-272"])

// Blacklist: wins over ALLOWED; useful to park one alias temporarily.
const DENIED = new Set<string>([])

// editor.remove() is a silent no-op for config-listed models (issue #63100).
// Disabling with enabled = false hides the model from the catalog and picker.
export default Plugin.define({
  id: "openai-allowlist",
  async setup(ctx) {
    await ctx.model.transform((editor) => {
      for (const model of editor.list(PROVIDER)) {
        const allowed = ALLOWED.size === 0 || ALLOWED.has(model.id)
        if (allowed && !DENIED.has(model.id)) continue
        editor.update(model.providerID, model.id, (draft) => {
          draft.enabled = false
        })
      }
    })
  },
})
