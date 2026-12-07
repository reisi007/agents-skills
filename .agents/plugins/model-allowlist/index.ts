// Repo-loaded, per-provider model allowlist plugin. See README.md here for
// installation, config.json semantics and verification.
import { readFileSync } from "node:fs"
import { Plugin } from "@opencode/plugin"
import { applyPolicy } from "./policy.mjs"

type Cap = { context?: number; input?: number }
type Policy = {
  enabled: string[]
  disabled: string[]
  limits: Record<string, Cap>
}
type Config = { policies: Record<string, Policy> }

// config.json drives the plugin decision (policies and caps); global
// opencode.jsonc defines the selectable alias entries and must agree with it.
// Read at runtime relative to this file: Bun needs no JSON import attributes.
const config: Config = JSON.parse(
  readFileSync(new URL("./config.json", import.meta.url), "utf8"),
)

export default Plugin.define({
  id: "model-allowlist",
  async setup(ctx) {
    await ctx.model.transform((editor) => {
      applyPolicy(editor, config)
    })
  },
})
