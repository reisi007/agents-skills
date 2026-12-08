// Repo-loaded, per-provider model allowlist plugin. See README.md here for
// installation, config.json semantics and verification.
import { readFileSync } from "node:fs"
import { Plugin } from "@opencode/plugin"
import {
  applyPolicy,
  applyWorkerAliases,
  createWorkerRuntime,
  nextTransition,
  nextUtcMidnight,
} from "./policy.mjs"

type Cap = { context?: number; input?: number }
type Policy = {
  enabled: string[]
  disabled: string[]
  limits: Record<string, Cap>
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
type Config = { policies: Record<string, Policy>; worker: WorkerSchedule }

// config.json drives the allowlist policies and the two forwarding targets.
// The switch rule itself comes from the configured runtime URL at setup; an
// optional worker.schedule is only a fallback. Global opencode.jsonc defines
// the selectable alias entries and must agree with the policies — except for
// the worker aliases, which this plugin owns. Read at runtime relative to this
// file: Bun needs no JSON import attributes.
const config: Config = JSON.parse(
  readFileSync(new URL("./config.json", import.meta.url), "utf8"),
)

// Bounded network access; the runtime loop catches failures and reuses its
// cached rule. Tests inject their own fetcher into createWorkerRuntime instead.
async function fetchJson(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) })
  if (!response.ok) throw new Error(`worker rules: HTTP ${response.status}`)
  return response.json()
}

export default Plugin.define({
  id: "model-allowlist",
  async setup(ctx) {
    await ctx.model.transform((editor) => {
      applyPolicy(editor, config)
    })

    // Fetch once before installing the aliases so the replayable transform
    // sees the current target. No rule and no fallback means no switch.
    const runtime = createWorkerRuntime({ config, fetchJson })
    await runtime.refresh()
    let currentTarget = runtime.target

    // Config-declared aliases are re-applied by OpenCode's config overlay after
    // transforms, so `worker` / `worker-300k` are deliberately NOT in global
    // opencode.jsonc.
    await ctx.provider.transform((editor) => {
      applyWorkerAliases(editor, config, currentTarget)
    })

    // Only the alias forwarding target changes at a rule boundary: no session
    // model switching, no change to root or any agents.<role>.model. No
    // per-minute polling: the state changes only at a rule-derived boundary
    // (buffer start, exclusive window end or day change), so sleep until the
    // next one, or until UTC midnight for a daily rule refresh when no
    // schedule is known. A wake schedules the next only after its async work
    // finishes, so wakes never overlap; cleanup stops the chain.
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const scheduleNextWake = () => {
      if (disposed) return
      const now = new Date()
      const wakeAt = nextTransition(now, runtime.schedule) ?? nextUtcMidnight(now)
      // One second past the boundary avoids firing early on whole-minute
      // comparisons; the clamp keeps a wake at least 1 s away and at most a
      // day away even with clock skew or a missing/malformed rule.
      const delay = Math.min(
        Math.max(wakeAt.getTime() - now.getTime() + 1_000, 1_000),
        86_400_000,
      )
      timer = setTimeout(() => wakeOnce(), delay)
    }
    const wakeOnce = async () => {
      try {
        const { target, changed } = await runtime.refresh()
        if (changed) {
          currentTarget = target
          await Promise.all([ctx.provider.reload(), ctx.model.reload()])
        }
      } catch (error) {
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
