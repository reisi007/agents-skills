// Repo-loaded quota/budget fallback plugin. See README.md here for
// installation, config.json semantics and verification.
import { readFileSync } from "node:fs"
import { Plugin } from "@opencode/plugin"
import {
  CooldownStore,
  cooldownMsFor,
  isQuotaFailure,
  modelKey,
  parseModelRef,
  planResolve,
  planRetry,
} from "./policy.mjs"

type ModelRef = { providerID: string; id: string; variant?: string }
type ChainMap = Record<string, string[]>
type Config = {
  chains?: ChainMap
  quotaErrorTypes?: string[]
  cooldownMs?: number
  minCooldownMs?: number
  maxCooldownMs?: number
  retryDelayMs?: number
}
type HookEvent = {
  sessionID: string
  agent?: string
  model: ModelRef
  error?: { type?: string; message?: string; retryAfterMs?: number }
  decision?: { retry: false } | { retry: true; delay: number }
}

const report = (message: string, ...rest: unknown[]) =>
  console.error(`model-fallback: ${message}`, ...rest)

// A broken config must not take the whole service down: the plugin then loads
// with no chains and changes nothing.
let config: Config = {}
try {
  const parsed: unknown = JSON.parse(
    readFileSync(new URL("./config.json", import.meta.url), "utf8"),
  )
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) config = parsed as Config
  else report("config.json is not an object; fallback disabled")
} catch (error) {
  report("config.json could not be read; fallback disabled", error)
}

// Diagnostics only: never the resolve target, so a variant survives.
const formatName = (ref: ModelRef) => {
  const key = modelKey(ref)
  if (!key) return "unknown model"
  return ref.variant ? `${key}#${ref.variant}` : key
}

export default Plugin.define({
  id: "model-fallback",
  async setup(ctx) {
    const cooling = new CooldownStore()
    const chains: ChainMap = config.chains ?? {}
    const quotaTypes: string[] = config.quotaErrorTypes ?? []

    // Report-only: the pure planners already skip malformed entries, so a
    // broken chain degrades to "no fallback", never to a crash.
    for (const [key, entries] of Object.entries(chains)) {
      // A variant in a chain key can never match: chains are looked up by the
      // variant-free model key.
      if (!parseModelRef(key) || key.includes("#")) report(`chain key ${key} is not provider/model; ignored`)
      if (!Array.isArray(entries)) {
        report(`chain ${key} is not an array; ignored`)
        continue
      }
      for (const entry of entries) {
        if (!parseModelRef(entry)) report(`chain ${key}: entry ${entry} is not provider/model[#variant]; skipped`)
      }
    }

    // An unavailable catalog entry is skipped; a failed catalog read falls back
    // to no availability filter rather than disabling the whole chain.
    const available = async () => {
      try {
        const models = (await ctx.model.list()).data
        return new Set(models.filter((model) => model.enabled !== false).map((model) => modelKey(model)))
      } catch (error) {
        report("model catalog read failed; chain entries are not availability-filtered", error)
        return undefined
      }
    }

    // Same-provider fallback per request: the session selection stays put, so
    // this needs no session mutation and runs again on every retry attempt.
    await ctx.session.hook("experimental.model.resolve", async (event: HookEvent) => {
      // Cheap precondition first: the catalog read and the plan only matter
      // while the request's selected model is cooling down.
      const coolingKeys = cooling.keys()
      const selectedKey = modelKey(event.model)
      if (!selectedKey || !Object.hasOwn(chains, selectedKey) || !coolingKeys.has(selectedKey)) return
      const fallback = planResolve({
        chains,
        selected: event.model,
        cooling: coolingKeys,
        available: await available(),
      })
      if (!fallback) return
      report(`${modelKey(event.model)} is cooling down; request routed to ${formatName(fallback)}`)
      event.model = fallback
    })

    // Quota failures are normally terminal; flip the decision and, for a
    // cross-provider or unroutable same-provider candidate, persist the
    // session model before the retry.
    await ctx.session.hook("retry", async (event: HookEvent) => {
      if (!isQuotaFailure(event.error, quotaTypes)) return
      const mark = modelKey(event.model)
      if (!mark) return
      const ttl = cooldownMsFor(event.error, config)
      cooling.mark(mark, ttl)
      let session
      try {
        session = await ctx.session.get({ sessionID: event.sessionID })
      } catch (error) {
        report("session read failed", error)
      }
      // A session without an explicit model runs its agent's default, which is
      // what the resolve hook sees; use it as the chain root too.
      let selection = session?.model
      if (!selection && event.agent) {
        try {
          selection = (await ctx.agent.get({ agentID: event.agent })).data.model
        } catch (error) {
          report("agent read failed; chain root falls back to the attempted model", error)
        }
      }
      const plan = planRetry({
        chains,
        selected: selection,
        attempted: event.model,
        cooling: cooling.keys(),
        available: await available(),
      })
      if (!plan?.next) {
        report(`${mark}: quota exhausted (${event.error?.type}), no chain candidate available; cooldown ${ttl}ms`)
        return
      }
      if (plan.switchSession) {
        try {
          await ctx.session.switchModel({ sessionID: event.sessionID, model: plan.next })
        } catch (error) {
          report(`switch to ${formatName(plan.next)} failed; not retrying`, error)
          return
        }
        report(`${mark}: quota exhausted (${event.error?.type}); session switched to ${formatName(plan.next)}`)
      } else {
        report(`${mark}: quota exhausted (${event.error?.type}); retrying on ${formatName(plan.next)}`)
      }
      event.decision = { retry: true, delay: config.retryDelayMs ?? 0 }
    })
  },
})
