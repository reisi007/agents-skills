// Fail-closed OpenAI model picker. See README.md in this directory for install,
// forwarding, white/blacklist and verification.
import { Plugin } from "@opencode/plugin"

const PROVIDER = "openai"

// Whitelist mode: only these alias IDs stay selectable; every other model —
// including models published later — is disabled (fail-closed).
// Empty ALLOWED = allow-all mode: everything except DENIED stays selectable.
const ALLOWED = new Set(["luna-latest-272", "terra-latest-272"])

// Blacklist: hides these IDs in both modes and wins over ALLOWED.
const DENIED = new Set<string>([])

// Never use editor.remove() here: it is a silent no-op for config-listed models
// (anomalyco/opencode#63100). enabled = false hides them from catalog and picker.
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
