---
name: Repo Plugins
description: 'TRIGGER when installing, configuring, updating or verifying the repo-loaded OpenCode plugins on a device: absolute plugins array path, no machine copy/symlink, service restart, the model-allowlist OpenAI policy and time-aware worker aliases, the model-300k capped aliases, and the model-fallback quota fallback chains.'
metadata:
  opencode/autoinvoke: false
---

# Repo Plugins — install and use the versioned OpenCode plugins

The repo owns plugins under `.agents/plugins/`, loaded from the versioned repo:
`git pull` updates code and config, with no machine copy or symlink. This hidden
skill is loaded by exact ID during setup; three plugins are shipped:
`model-allowlist` (policies, family/worker aliases), `model-300k` (automatic
capped aliases for large models) and `model-fallback` (quota/budget fallback
chains).
Extended detail lives in [`references/details.md`](references/details.md).

## Install (per device)

```jsonc
// ~/.config/opencode/opencode.jsonc
"plugins": [
  "/absolute/path/to/agents-skills/.agents/plugins/model-allowlist",
  "/absolute/path/to/agents-skills/.agents/plugins/model-300k",
  "/absolute/path/to/agents-skills/.agents/plugins/model-fallback"
]
```

Configured local paths must be directories. Remove stale copies —
`~/.config/opencode/plugins/openai-allowlist/` or `openai-allowlist.ts` (also an
older `model-allowlist/` or `model-fallback/` copy, or a direct
`model-allowlist.ts` / `model-fallback.ts`): auto-discovery would register the
ID twice. Restart the service; a plain `reload` can report a stale catalog:

```sh
opencode service restart
opencode plugin list          # model-allowlist, model-300k and model-fallback / local must appear
```

## What `model-allowlist` does

`.agents/plugins/model-allowlist/config.json` is the versioned source of truth.
Only `openai` has a policy: a whitelist of the four stable OpenAI aliases, each
capped at `limit.context` / `limit.input` = `272000`; every other — including
future — OpenAI model is disabled. Providers with no policy (including
`opencode-go`) are untouched by a policy. No `*-free` target; root and every
`agents.<role>.model` stay on the configured 300k alias.

## Family aliases

The plugin also defines seven `familyAliases` rules (seven active picker
aliases), keyed `provider/family` in `config.json`: OpenAI
`luna-272k` / `terra-272k` / `sol-272k` / `astra-272k`
(all capped 272000/272000) and OpenCode Go `deepseek-flash-300k` /
`hy-flash-300k` (`Hy Flash (300k)`, currently Hy4, the fixed plugin-owned
300k Hy default) / `muse-ember-300k` (all capped at `300000` context, `input`
inherited). They forward to the highest **stable
numeric version** of their family in the **same provider's registered catalog**
(`gpt-6` < `gpt-6.1`, DeepSeek v4.1 < v5, Hy4 < Hy5). A version comes from the
anchored config regex's named `version` group on the model ID — never from
release dates. Prereleases rank below finals, deprecated candidates are excluded,
unknown/ambiguous candidates fail closed and keep the last good target with a
diagnostic. A single eligible candidate still gets its alias. Free is eligible
only with positively verified unlimited quota in the same provider/family; the
current tracker has none, so Free is excluded.

All family aliases are **plugin-owned**: never define them under
`providers.*.models` in global `opencode.jsonc` (its late overlay would pin
their `modelID`); global config may reference plugin-owned alias IDs such
as `opencode-go/hy-flash-300k` as `model` strings only. The Luna/Terra
entries were migrated out of global config; Sol/Astra exist only as
plugin-owned aliases. Root and all agent model assignments were not changed. Refresh reuses the bounded tracker fetch at
`quotaUrl` (same URL as `worker.rulesUrl`): setup plus daily/rule-boundary
wakes, no per-minute polling. Each wake refreshes the registered provider
catalog; the model listing reloads only on a real target change. Sources that
fail keep their last valid state. Detail: `references/details.md` and the plugin
README.

## Capped aliases for large models (`model-300k`)

`.agents/plugins/model-300k/` creates one picker alias for every non-disabled
model of each configured provider (`opencode-go` and `opencode`) whose
`limit.context` is above the `300000` cap in its `config.json`. Alias IDs get
`-300k`; labels get ` (300k)` after stripping word `latest`, dotted and
standalone versions (`V4.1`, `GPT-5`), release stamps (`1214`) and compact
family markers (`Hy4`). One-letter identity names such as `o3`, Free and
Contributor tiers, and the special Worker aliases are preserved. Free models
are included. Two dedupe rules
apply per provider: no alias when its ID already exists in that provider, and
no alias when another static capped alias of the same provider already
forwards to the same target model ID (e.g. model-allowlist's
`deepseek-flash-300k` covering `deepseek-v4.1-flash`, and the active family
alias `hy-flash-300k` covering `hy4-flash`, so no duplicate direct
`hy4-flash-300k` alias is planned); an alias in one provider never suppresses
a same-ID model in the other. The dynamic `worker-300k` alias is not counted
as coverage because its target changes with peak rules, so a static
`hy4-flash-300k` is still generated when no family alias covers that target.
Per-model rows include `opencode/muse-ember-1.1-free-300k`. Uncapped catalog
originals of `opencode-go` and `opencode` get display-only
`<sanitized name> (<window>)` labels (e.g. `DeepSeek Flash (1M)`,
`MiMo-Flash Free (200k)`); no model ID or limit changes. All `-300k` aliases
are plugin-owned and must never be declared manually in global config. The
plugin only touches `ctx.provider.transform`: no fetch, timer, model transform
or session switch. Detail: `.agents/plugins/model-300k/README.md`.

## Time-aware worker aliases

`worker` and `worker-300k` share one underlying target at a time, so the user does
not watch peak/off-peak pricing windows. The applicable windows are read at
runtime from the versioned model data
(`https://ocgo-pricing.all-the.rest/data/latest.json`): `peakRules` is selected
generically by mapping the configured off-peak target's ID to its rule key, or
directly via `worker.ruleKey` when set (shipped targets
`opencode-go/deepseek-v4.1-flash` off-peak / `opencode-go/hy4-flash` peak,
shipped `ruleKey` `deepseekv4.1flash1214`) — no schedule is hardcoded in the
plugin. An
explicit schedule in `config.json` is a **fallback** used only when that runtime
data has no rule. There is no default schedule: with neither runtime data nor an
explicit schedule both aliases keep the off-peak target and do not switch. The
leading buffer is a configurable policy parameter (shipped 15 minutes), not a
fixed time rule. There is no poll interval: after its one setup fetch the
plugin wakes only at the next boundary derived from the rule (buffer start,
exclusive window end or day change), plus once daily at UTC midnight when no
schedule is known. It reloads aliases only when the forwarding target actually
changes, and setup cleanup clears the pending wake.

`worker-300k` differs **only** by `limit.context: 300000` in opencode: not a
separate 300k catalog model, and both aliases always carry the same `modelID`.
The picker names are `Worker` / `Worker (300k)` (set by the plugin; IDs stay
`worker` / `worker-300k`). Neither target is a `*-free` model. Targets and cap live under the top-level
`worker` key in `config.json`; the optional fallback schedule is `worker.schedule`.

These aliases are **plugin-owned**: never declare `worker` or `worker-300k` in
global `opencode.jsonc` — config aliases are re-applied after transforms and
would pin their `modelID`. The switch changes forwarding only: no session model
switching, no root/role change.

### Worker reasoning variants

The same `worker` block in `config.json` owns a generic slot → effort map under
`variants`, keyed by the **stable** IDs `low`, `medium` and `high`, plus
`defaultVariant: "medium"`. The shipped map (effort values only; the target IDs
stay under `worker.targets`):

```jsonc
"variants": {
  "low":    { "offPeak": "low",  "peak": "none" },
  "medium": { "offPeak": "high", "peak": "high" },
  "high":   { "offPeak": "max",  "peak": "high" }
},
"defaultVariant": "medium"
```

IDs never change when the target switches; only the mapped effort does. Core
resolves a variant ID literally named `default` to "no variant", so that ID
cannot carry settings: the default is written into each alias's base
`settings.reasoningEffort` using the mapped `medium` effort for the current
slot. The three IDs remain real variants, selectable by hand via `/model`
variant cycling or per call with `opencode-go/worker#low`,
`opencode-go/worker#medium` or `opencode-go/worker#high`.
Configure the map in `config.json` only, never in global config. Missing or
invalid entries are ignored, and a config without `variants` leaves the
catalog's own variants untouched.

## Quota fallback chains (`model-fallback`)

`.agents/plugins/model-fallback/config.json` maps a failed model key
`provider/model` to an ordered chain of `provider/model[#variant]` entries;
nested chain keys expand in place. On a quota-class error (`quotaErrorTypes`:
`provider.quota`, `provider.free-limit`, `provider.go-limit`,
`provider.budget-limit`, `provider.model-budget-limit`) the failed model is
marked cooling (`retryAfterMs` or `cooldownMs` 900000, clamped to
`minCooldownMs` 60000 / `maxCooldownMs` 86400000) and the next available entry
is retried with `retryDelayMs` (0). Same-provider hops are transparent per
request via `experimental.model.resolve`; a cross-provider hop (or a pick the
resolve hook would not route) persists the session model via
`ctx.session.switchModel`, so the session stays on it.
No chain or no candidate leaves the original error; OpenCode still caps at 10
retries per step; cooldowns are in-memory and reset with the service. The
plugin owns no models and changes no root/agent selection; `model-allowlist`
aliases are valid chain entries. Detail: `.agents/plugins/model-fallback/README.md`.

## Usage prompts

- "Use `worker` for the long background analysis; it follows the current
  applicable rule on its own."
- "Use `worker-300k` when a 300k context budget matters and the rest should be
  compacted early."
- "Which model are `worker` and `worker-300k` forwarding to right now?" — answer
  from the `jq` output below, not from global config.

## Change procedure

1. Edit `config.json` (targets, cap, variant map, optional fallback schedule for
   `model-allowlist`; chains, error types, cooldowns for `model-fallback`) in
   the repo, not a machine copy.
2. Restart the service: `opencode service restart`.
3. Run the unit suites and the `jq` checks below; report what changed. The
   suites cover the scheduled wakes and fallback policy offline — there is no
   poll interval to observe. After any config change, restart and verify; never
   edit global config or touch a remote device unless asked.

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

Expected: `opencode plugin list` shows `model-allowlist / local`,
`model-300k / local` and `model-fallback / local`; the four OpenAI aliases at `272000/272000`, the three active Go
family aliases (`deepseek-flash-300k`, `hy-flash-300k`, `muse-ember-300k`) forwarding to the top
stable family version at `300000` context (`input` inherited), the
`model-300k` per-model `-300k` rows, worker aliases on
one target with `worker-300k` capped at `300000`; `model-fallback` logs
`model-fallback: …` lines on a quota failure and `node --test` covers its
chain/cooldown policy.

Expected results and example config edits: `references/details.md`; full
operational detail: `.agents/plugins/model-allowlist/README.md` and
`.agents/plugins/model-fallback/README.md`.
