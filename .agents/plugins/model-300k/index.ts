// Repo-loaded plugin: one `-300k` capped alias per enabled model of one
// provider whose context window exceeds the configured cap. See README.md.
// Provider transforms (not model transforms) can create new model entries;
// model-allowlist uses the same hook for its worker and family aliases.
import { readFileSync } from "node:fs"
import { Plugin } from "@opencode/plugin"
import { applyCappedAliases, applyLabelRenames } from "./policy.mjs"

type Config = {
  providerID: string
  contextCap: number
  aliasSuffix: string
  nameSuffix: string
  labelProviderIDs: string[]
}

const config: Config = JSON.parse(
  readFileSync(new URL("./config.json", import.meta.url), "utf8"),
)

export default Plugin.define({
  id: "model-300k",
  async setup(ctx) {
    await ctx.provider.transform((editor) => {
      try {
        applyLabelRenames(editor, config)
        applyCappedAliases(editor, config)
      } catch (error) {
        // A broken catalog must never break the session.
        console.error("model-300k: capped alias transform failed", error)
      }
    })
  },
})
