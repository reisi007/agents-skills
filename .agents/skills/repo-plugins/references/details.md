# Repo plugins — setup and verification detail

Background for the hidden `repo-plugins` skill. Three versioned plugins live under
`.agents/plugins/`: `model-allowlist/` (four files: `index.ts`, `policy.mjs`,
`config.json`, `README.md`; the full operational guide is that README),
`model-300k/` (same four-file layout; see the section below) and
`model-fallback/` (same four-file layout; see its README and the section below).

## Why the repo path matters

The global `plugins` array must hold an **absolute path to the directory**, e.g.
`/absolute/path/to/agents-skills/.agents/plugins/model-allowlist`. Configured
local paths must be directories. A machine copy or symlink would drift from
`git pull`; a stale `~/.config/opencode/plugins/openai-allowlist/` directory or
`openai-allowlist.ts` file (likewise an older `model-allowlist/` or
`model-fallback/` copy or a direct `model-allowlist.ts` / `model-fallback.ts`)
is auto-discovered and registers the same plugin ID twice. Delete those, then
run `opencode service restart` — a plain `reload` can report a stale catalog.

## Policy semantics (`config.json`)

- `policies` is keyed by `providerID`. `enabled` non-empty = whitelist (only
  listed IDs active, including future models disabled); `enabled: []` =
  blacklist; `disabled` always wins in both modes. `limits` are downward-only
  ceilings on `context` and `input`.
- Shipped: only `openai`, with the four stable aliases at `272000` / `272000`.
  There is deliberately no 1M OpenAI variant: every other OpenAI catalog model
  (including future 1M entries) is disabled and the four aliases cap both
  `context` and `input` at `272000` even when the target advertises more.
  Providers without a policy — including `opencode-go` — are untouched by a
  policy: its catalog originals stay uncapped, while the active plugin-owned
  `familyAliases` rules cap `deepseek-flash-300k` / `hy-flash-300k` /
  `muse-ember-300k` at `limit.context` `300000` (`input` inherited).
  `hy-flash-300k` (`Hy Flash (300k)`, currently forwarding to Hy4) is the
  fixed plugin-owned 300k Hy default — not the time-aware `worker`. Global
  config may reference `opencode-go/hy-flash-300k` as a `model` string, but
  must not define it (or any plugin-owned alias) under
  `providers.*.models`; `model-300k` dedupe skips a duplicate direct
  `hy4-flash-300k` alias because `hy-flash-300k` already covers `hy4-flash`
  by target ID. The dynamic `worker-300k` is not counted as coverage (its
  target changes with peak rules), so a static `hy4-flash-300k` is still
  created when no family alias covers `hy4-flash`; all `-300k` aliases are
  plugin-owned and never declared manually in global config.
- The plugin-owned family aliases are in `familyAliases` (see below), not in
  global config; keep them in the OpenAI policy's `enabled` list so they stay
  selectable.
- `worker` is a separate top-level key, not a policy: the two `provider/model`
  targets (shipped: `opencode-go/deepseek-v4.1-flash` off-peak,
  `opencode-go/hy4-flash` peak), `limit.context` `300000` (only `worker-300k`
  caps, whichever model is active), the configurable `minutesBefore` buffer
  (shipped `15`), and an **optional** `schedule` object (`timezone: "UTC"`,
  `days`, `windowsUtc`, `minutesBefore`) used only as a fallback when runtime
  `peakRules` have no rule for the target. Runtime model data
  (`https://ocgo-pricing.all-the.rest/data/latest.json`) is primary: its
  `peakRules` are selected generically by mapping the configured off-peak target
  ID to a rule key, or directly via `worker.ruleKey` when set (shipped:
  `deepseekv4.1flash1214`, the current tracker key). With neither a runtime
  rule nor an explicit schedule there is no switch — both aliases keep the
  off-peak target.
- Refresh is scheduled, not polled: after the setup fetch the plugin sleeps
  until the next state change derived from the rule (leading-buffer start,
  exclusive window end, day boundary) and re-fetches there; with no known
  schedule it wakes at UTC midnight once a day. Each wake refreshes the
  provider catalog; the model listing reloads only on an actual target
  change. Cleanup clears the pending timeout, and the pure `nextTransition`
  helper in `policy.mjs` is unit-tested.
- `worker.variants` maps the stable IDs `low` / `medium` / `high` to a reasoning
  effort per target slot; `worker.defaultVariant` (`medium`) chooses the effort
  written into each alias's base `settings.reasoningEffort` for the current
  slot. IDs stay fixed when the target switches; only efforts change. A variant
  literally named `default` cannot hold settings (core treats it as "no
  variant"), so the default lives in base settings. Pick a variant manually with
  `/model` variant cycling or a qualified per-call ref — `opencode-go/worker#low`,
  `opencode-go/worker#medium`, `opencode-go/worker#high`. Invalid/missing entries
  are ignored; without `variants` the catalog's own variants are left alone.
  Configure it in `config.json`, never in global config.

## Family aliases (`familyAliases`)

The top-level `familyAliases` block has `quotaUrl` (same tracker document as
`worker.rulesUrl`) and `families`, keyed `providerID/family`. Shipped rules:

```jsonc
"openai/gpt-luna":  { "alias": "luna-272k", "name": "Luna (272k)",
                      "versionPattern": "^gpt-(?<version>\\d+(?:\\.\\d+)?)-luna(?:-(?!healthcare(?:-|$)).*)?$",
                      "limit": { "context": 272000, "input": 272000 } }
// openai/gpt-terra -> terra-272k, same 272000/272000 caps
// openai/gpt-sol -> sol-272k, same 272000/272000 caps (no settings override)
// openai/gpt-astra -> astra-272k, same 272000/272000 caps (no settings override)
// opencode-go/deepseek-flash -> deepseek-flash-300k, context capped 300000
// opencode-go/hy-flash -> hy-flash-300k, context capped 300000 (input inherited), plugin-owned fixed 300k default (currently Hy4)
// opencode-go/muse-ember -> muse-ember-300k, context capped 300000
```

`versionPattern`'s anchored named `version` group is parsed into numeric
tuples; no release dates are consulted. `[6]` < `[6,1]`, `[4,1]` < `[5]`,
`[4]` < `[5]` (Hy4 → Hy5). Selectable candidates must be real registered
catalog models of that provider with matching `family`, `id === modelID` and
`type: chat`; active/stable/final releases rank above preview/alpha/beta/rc/
experimental IDs or statuses. Config/worker aliases and `deprecated` models
are excluded; unknown statuses are skipped. With no stable candidate the
previous target is kept and a diagnostic logged. A tie at the top version is
ambiguous and also keeps the last target. The OpenAI patterns also exclude
`-healthcare` harness variants, so they never tie with the bare model at the
same version. One eligible candidate still yields its stable alias.

Free routes require *positive* `unlimited: true` or `quota: "unlimited"` in
the tracker's `freeModels`, with `fullId` under the same provider, plus family
match; otherwise they are excluded with a diagnostic. The live tracker
(`https://ocgo-pricing.all-the.rest/data/latest.json`, checked 2026-12-08)
declares free models as limited-time and gives no unlimited flag; most free
IDs are under provider `opencode` (e.g. `opencode/hy4-flash-free`), not
`opencode-go`, so none is currently eligible. On a same-version paid/unlimited
tie the unlimited route wins. The worker free-target guard is unchanged.

Seven active aliases are created in `ctx.provider.transform` by copying the
chosen catalog definition and overlaying name/modelID, downward-only limit
ceilings and settings. OpenCode
re-applies config-declared aliases in a **late** model transform, so an alias
still present in `opencode.jsonc` would be pinned to its fixed `modelID`. The
Luna/Terra aliases were therefore migrated out of global config (backup first,
preserve unrelated JSONC); Sol/Astra exist only as plugin-owned aliases.
Global config may reference plugin-owned alias IDs (root `model` and
`agents.<role>.model` may name e.g. `opencode-go/hy-flash-300k`), but must not
define those aliases under `providers.*.models`. Do not re-add any family
alias definition to global config.

Refresh reuses the single bounded tracker fetch: at setup, then at each
rule-derived wake (maximum one-day delay). Each wake refreshes the registered
provider catalog, where family versions are sourced; no per-minute polling.
A failed fetch keeps the last rule/evidence and therefore the last target.
`ctx.model.reload()` runs only when a target changes. Setup cleanup clears the
timer. `model-allowlist` performs no session model switching and never calls
`session.switchModel`; only `model-fallback` does that (see below).

## Automatic capped aliases (`model-300k`)

`.agents/plugins/model-300k/` is a repo-loaded plugin (four files:
`index.ts`, `policy.mjs`, `config.json`, `README.md`). Its `config.json` holds
`providerIDs` (`opencode-go` and `opencode`), `contextCap` (`300000`),
`aliasSuffix` (`-300k`), `nameSuffix` (` (300k)`). For every non-disabled model
of each configured provider with a numeric `limit.context > contextCap` and
`id === modelID` (never an alias of an alias), the provider transform writes
one alias per model that copies the source definition,
sets `modelID` to the source, `name` to
`sanitizeName(source.name ?? source.modelID ?? source.id) + nameSuffix`,
`limit` to `{ ...source.limit, context: contextCap }` and `enabled: true`. Free
models are eligible.

`sanitizeName` removes case-insensitive word `latest`, dotted and standalone
version tokens (`V4.1`, `1.4`, `V4`, `GPT-5`), release stamps (`1214`, `1017`)
and compact family markers such as `Hy4`, then collapses repeated
whitespace/dashes and trims. One-letter identity names such as `o3`, Free and
Contributor tiers, and the special Worker aliases are preserved.
`DeepSeek V4.1 Flash 1214` becomes `DeepSeek Flash`, so the alias label is
`DeepSeek Flash (300k)`. `Contributor` is protected: it marks training on
contributor data, is never stripped and is restored from the model ID when the
catalog name drops it (`iceman-contributor-free` shown as `Iceman Free` becomes
`Iceman Contributor Free`) for both capped alias and display-only labels,
without duplication. The ID is read only for that marker, never used as a
label.

Label normalization is display-only and covers every enabled real catalog
original (`id === modelID`) of the configured `providerIDs` (`opencode-go` and `opencode`):
its name becomes `<sanitized name> (<actual context window>)`, e.g.
`DeepSeek Flash (1M)` for a `1000000` context, `SubQ Savant Free (4M)`,
`MiMo-Flash Free (200k)`. The formatter emits exact multiples of
`1048576`/`1000000` as `M` and of `1000` as `k`, otherwise a rounded `k`; it
returns no marker for non-positive or non-numeric context. `sanitizeName`
strips a trailing ` (…k)` / ` (…M)` marker, so replaying the transform is
idempotent; aliases, disabled models, IDs, limits, costs and role assignments
are untouched.

Two dedupe rules apply per provider and avoid duplicate picker rows: skip
when the generated alias ID already exists among that provider's models, and
skip when a capped alias of that provider (`id !== modelID`, `aliasSuffix`,
`limit.context <= contextCap`) already forwards to the same source model.
Coverage is by target ID within the provider, never by display-name string,
so the label is not authored twice, and a capped alias in one provider never
suppresses a same-ID model in the other. The latter rule suppresses a second
row for `deepseek-v4.1-flash`, already covered by family alias
`deepseek-flash-300k`, and for `hy4-flash`, already covered by the active
family alias `hy-flash-300k` — so no duplicate direct `hy4-flash-300k` alias
is planned. The root/agent 300k Hy default is that plugin-owned
`hy-flash-300k` alias; global config may reference it as a `model` string but
must not define it (or any `-300k` alias) under `providers.*.models`. The
dynamic `worker-300k` alias is not counted as coverage because its target
changes with peak rules, so a static `hy4-flash-300k` is still generated when
no family alias covers its target. Register this plugin after
`model-allowlist` so its dedupe sees those aliases.
Replays are idempotent because aliases this plugin creates are excluded.
The plugin uses only `ctx.provider.transform` — no fetch, timers, model
transform or `session.switchModel`. Verify with
`node --test tests/model-300k/*.test.mjs` and the `/api/model` `jq` listing.

## Quota fallback chains (`model-fallback`)

`.agents/plugins/model-fallback/` is a repo-loaded plugin (`index.ts`,
`policy.mjs`, `config.json`, `README.md`); its README is the operational guide.
`chains` in its `config.json` maps a model key `provider/model` to an ordered
list of `provider/model[#variant]` entries; a `#variant` is carried into the
per-request resolve target. An entry that is itself a chain key is expanded
recursively in place (the key stays a candidate, its own chain follows it);
duplicates and cycles are removed, the root is never its own fallback, and
malformed entries are skipped (and reported once at setup). Shipped chains: the
four OpenAI 272k aliases each fall through the other three, then
`opencode-go/deepseek-flash-300k`, then
`opencode-go/muse-ember-300k`; `opencode-go/deepseek-flash-300k`,
`opencode-go/hy-flash-300k` (the plugin-owned fixed 300k Hy default),
`worker` and `worker-300k` fall through to the paid Muse Ember alias.

Mechanism (OpenCode V2 hooks):

- `experimental.model.resolve` runs per request and on every retry attempt.
  While the selected model's own chain key is cooling, it assigns the first
  non-cooling, available entry of the SAME provider to `event.model`. OpenCode
  rejects a different provider there (`ModelUnavailableError`), so this hook
  never crosses providers and never mutates the session.
- `retry` fires on a failed request. Only an `error.type` in `quotaErrorTypes`
  qualifies: `provider.quota`, `provider.free-limit`, `provider.go-limit`,
  `provider.budget-limit`, `provider.model-budget-limit`.
  `provider.rate-limit` and `provider.auth` are not in that set. The hook marks
  the failed key cooling, reads the session model (`ctx.session.get`; fallback:
  the agent's default model via `ctx.agent.get` when the session has none),
  roots the chain at the selection when it is a configured chain key, else at
  the attempted model, and picks the first non-cooling, available candidate of
  any provider. A pick calls `ctx.session.switchModel` before the retry when it
  is cross-provider or when the next resolve hook would not route it (the
  selected key is not a cooling chain root), so the session's selected model
  changes permanently for that session; otherwise no switch happens and the
  next resolve routes per request. Either way the hook sets
  `event.decision = { retry: true, delay: retryDelayMs }`, because quota errors
  are normally terminal.

Cooldown: `retryAfterMs` when finite and non-negative, else `cooldownMs`
(900000), clamped to `[minCooldownMs 60000, maxCooldownMs 86400000]`. The
store is in-memory only and resets with the service; expiry is exclusive at
`expiry <= now`. Availability comes from `(await ctx.model.list()).data`,
treating only `enabled !== false` as available; a failed catalog read skips
the filter instead of disabling the chain. No chain or no candidate leaves the
original error (the cooldown is still recorded).

Limits: no proactive quota API — the first failure is always paid; OpenCode's
hard cap of 10 retries per step remains; a cross-provider hop persists for the
session. The plugin calls no `model.reload`, owns no models and changes no
alias, root or `agents.<role>.model`; `model-allowlist` aliases are valid chain
keys and entries.

Verification: `node --test tests/model-fallback/*.test.mjs` covers the pure
policy (`policy.mjs`: parse/format/modelKey, chain expansion, quota
classification, cooldown formula and store, `planResolve`/`planRetry`) and the
wiring/config text (`wiring.test.mjs`: both hooks, retry-only `switchModel`,
shipped keys and types). `opencode plugin list` shows `model-fallback / local`.
Service log lines are `model-fallback: <key> is cooling down; request routed to
<target>`, `model-fallback: <key>: quota exhausted (<type>); session switched
to <target>`, `model-fallback: <key>: quota exhausted (<type>); retrying on
<target>`, or `model-fallback: <key>: quota exhausted (<type>), no chain
candidate available; cooldown <ms>ms`.

## Example config edits

Example — optional **fallback** schedule, not a default. Runtime `peakRules` win
when present, so this applies only when the model data has no rule for the
configured `ruleKey`/off-peak target; with neither source there is no switch. Days and
hours below are arbitrary — replace with your own:

```jsonc
"worker": {
  "schedule": {
    "timezone": "UTC",
    "days": [1, 2, 3, 4, 5],       // example fallback only
    "windowsUtc": [[1, 4], [6, 11]], // example fallback hours
    "minutesBefore": 30           // configurable policy parameter, not a fixed rule
  }
}
```

Switch a target by replacing one of the two `provider/model` strings under
`worker.targets` with a real catalog model ID — never a `*-free` model. Both
aliases keep the same target; only `worker-300k` caps context at `300000`.

Example — the shipped variant map (effort values only; target IDs stay under
`worker.targets`). Replace values with efforts supported by your targets:

```jsonc
"worker": {
  "variants": {
    "low":    { "offPeak": "low",  "peak": "none" },
    "medium": { "offPeak": "high", "peak": "high" },
    "high":   { "offPeak": "max",  "peak": "high" }
  },
  "defaultVariant": "medium"
}
```

The IDs stay `low` / `medium` / `high`; only the mapped efforts change with the
targets. The default is base `settings.reasoningEffort` because core ignores a
variant named `default`; manual selection via `/model` or a qualified ref —
`opencode-go/worker#low`, `opencode-go/worker#medium`, `opencode-go/worker#high`.
After any edit: `opencode service restart`, then the checks below.

## Expected verification output

```sh
node --test tests/model-allowlist/*.test.mjs tests/model-300k/*.test.mjs tests/model-fallback/*.test.mjs
opencode plugin list
opencode api get /api/model | jq -r '
  .data[] | select(.enabled == true) |
  [.providerID, .id, .name, .modelID, (.limit.context|tostring), (.limit.input|tostring)] | @tsv'
opencode api get /api/model | jq -r '
  .data[] | select(.id == "worker" or .id == "worker-300k") |
  [.providerID, .id, .name, .modelID, (.limit.context|tostring)] | @tsv'
```

`opencode plugin list` shows `model-allowlist / local`, `model-300k / local` and
`model-fallback / local`. The first `jq` filter
shows under `openai` exactly the four stable aliases at `272000`/`272000`, plus
under `opencode-go` the active `deepseek-flash-300k` / `hy-flash-300k` /
`muse-ember-300k` family aliases pointing at the top stable family version,
capped at `300000` context (`input` inherited; `hy-flash-300k` currently
forwards to Hy4 and is the fixed plugin-owned 300k default), and the
per-model `-300k` aliases across both providers such as
`opencode-go/subq-savant-1.4-free-300k` and
`opencode/muse-ember-1.1-free-300k` (no duplicate direct `hy4-flash-300k` row
while `hy-flash-300k` covers `hy4-flash`). Global config may reference
`opencode-go/hy-flash-300k` but must not define it under
`providers.*.models`. The second shows both worker rows under
`opencode-go`, with the same `modelID` for the current applicable rule
(shipped targets: `deepseek-v4.1-flash` off-peak, `hy4-flash` peak) and
distinct picker names `Worker` / `Worker (300k)`; `worker-300k` is at
`300000` (`worker` shows the target's own full context). With
no runtime rule and no fallback schedule both rows show the off-peak target.
There is no per-minute refresh to observe: the suite stubs the timer and checks
the scheduled wake offline.

See also `update-models/references/provider-allowlist.md` and
`update-models/references/context-caps.md` (load `update-models` by exact ID).
