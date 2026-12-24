# model-fallback — quota/budget fallback chains

A local OpenCode V2 plugin that retries a request on the next model of a
configurable chain when a model's usage quota or budget is exhausted. Chains
may cross providers. Same-provider hops are transparent per request; hops the
resolve hook cannot route, and cross-provider hops, switch the session model
before the retry.

`config.json` here is the source of truth. The plugin is loaded from the
versioned repo; `git pull` updates code and config together.

## Install (every device)

Point the global `plugins` array at this **directory** (absolute path, adjusted
per device) next to `model-allowlist` and `model-300k`. Remove any stale
`~/.config/opencode/plugins/model-fallback/` copy or direct `.ts` file so the
plugin ID is not registered twice. Restart the service:

```jsonc
// ~/.config/opencode/opencode.jsonc
"plugins": [
  "/absolute/path/to/agents-skills/.agents/plugins/model-allowlist",
  "/absolute/path/to/agents-skills/.agents/plugins/model-300k",
  "/absolute/path/to/agents-skills/.agents/plugins/model-fallback"
]
```

```sh
opencode service restart
opencode plugin list          # model-fallback / local
```

The four versioned files are:

```text
index.ts     ← plugin wiring: resolve hook + retry hook
policy.mjs   ← pure chain/cooldown policy (node --test)
config.json  ← chains, error types, cooldown/retry settings (edit this)
README.md    ← this file; full setup detail: hidden `repo-plugins` skill
```

## Mechanism — two hooks

- **`experimental.model.resolve`** — per request. When the session's selected
  model is cooling down and has a chain, the first cooling-free, available
  entry of the **same provider** is assigned to `event.model`. OpenCode allows
  only the same `providerID` there; the session selection is unchanged. The
  hook runs again on every retry attempt, so a same-provider hop needs no
  session mutation.
- **`retry`** — on a quota-class failure. The failed model is marked cooling,
  then `planRetry` picks the first candidate of the session selection's chain
  (the session model, else the agent's default model, else the attempted
  model's chain). If the pick is **cross-provider**, or the next resolve hook
  would not route it (the selected key is not a cooling chain root),
  `ctx.session.switchModel` persists the new session model before the retry;
  otherwise the next resolve hook routes per request.
  `event.decision = { retry: true, delay }` forces the retry, because quota
  failures are normally terminal.

A cross-provider hop — or a same-provider pick the resolve hook cannot route —
changes the session's selected model permanently for the rest of that session;
a routable same-provider hop does not.

## Configuration (`config.json`)

- `chains` — keyed by `provider/model` (the model that failed). Each value is
  an ordered list of `provider/model` or `provider/model#variant` entries. A
  variant is carried into the per-request resolve target. An entry that is
  itself a chain key is expanded recursively in place (its own chain follows
  it), duplicates and cycles are removed, the root is never its own fallback,
  malformed entries are skipped.
- `quotaErrorTypes` — shipped: `provider.quota`, `provider.free-limit`,
  `provider.go-limit`, `provider.budget-limit`,
  `provider.model-budget-limit`. Any other error type is left alone.
- `cooldownMs` (900000), `minCooldownMs` (60000), `maxCooldownMs` (86400000) —
  a failure cools its model for `retryAfterMs` when finite and non-negative,
  else `cooldownMs`, clamped to `[minCooldownMs, maxCooldownMs]`.
- `retryDelayMs` (0) — delay passed to the retry decision, in milliseconds.
- Chain entries are availability-filtered against the enabled model catalog
  (`ctx.model.list()`); a failed catalog read skips the filter instead of
  disabling the plugin. If `config.json` itself cannot be read, the plugin
  loads with no chains (logs once) and changes nothing.

## Behavior on a quota error

1. The `retry` hook matches `error.type` against `quotaErrorTypes`.
2. It marks the failed model key cooling and reads the session model (falling
   back to the agent's default model when the session has none).
3. It expands the chain and picks the first non-cooling, available candidate.
4. No chain or no candidate → no `retry` decision; the original error stands
   (the cooldown is still recorded and logged).
5. Candidate found → cross-provider (or a same-provider pick the resolve hook
   would not route) switches the session, otherwise the retry stays
   transparent; the hook sets `{ retry: true, delay }`. The built-in hard cap
   of 10 retries per step remains.
6. Cooldowns live in memory only and reset with the service.

## Interaction with `model-allowlist`

Aliases created by `model-allowlist` (`astra-272k`, `sol-272k`,
`deepseek-flash-300k`, …) — including the plugin-owned `hy-flash-300k` fixed
300k Hy default (`Hy Flash (300k)`, currently forwarding to Hy4) — and
per-model `-300k` aliases from `model-300k` (such as
`opencode/muse-ember-1.1-free-300k`, plus a static `hy4-flash-300k` when no
family alias covers that target) are valid chain keys and entries. Global
config may reference `opencode-go/hy-flash-300k` as a `model` string, but must
not define plugin-owned aliases under `providers.*.models`. This plugin owns
no models, does not call `model.reload`, and changes no alias, root model or
`agents.<role>.model`; it only selects among models the catalog already exposes.

## Verify

```sh
node --test tests/model-fallback/*.test.mjs
opencode plugin list
```

`opencode plugin list` shows `model-fallback / local`. During operation the
service log carries `model-fallback: …` lines: `… is cooling down; request
routed to …` (same-provider resolve), `… quota exhausted … session switched to
…` (cross-provider), `… retrying on …` (same-provider retry) or `… no chain
candidate available; cooldown …ms`. After any config edit:
`opencode service restart`.

## Limits

- No proactive quota API: the plugin learns about exhaustion only from a
  failed request, so the first failure is always paid.
- A cross-provider hop persists the session model for that session; later
  requests use it until switched back (or until its own chain applies).
- Retries are bounded by OpenCode's 10-retry-per-step cap; a chain with many
  entries gets at most one attempt per entry per retry budget.
