# Repo plugins — setup and verification detail

Background for the hidden `repo-plugins` skill. The versioned source of truth
is `.agents/plugins/model-allowlist/` (four files: `index.ts`, `policy.mjs`,
`config.json`, `README.md`); the full operational guide is that README.

## Why the repo path matters

The global `plugins` array must hold an **absolute path to the directory**, e.g.
`/absolute/path/to/agents-skills/.agents/plugins/model-allowlist`. Configured
local paths must be directories. A machine copy or symlink would drift from
`git pull`; a stale `~/.config/opencode/plugins/openai-allowlist/` directory or
`openai-allowlist.ts` file (likewise an older `model-allowlist/` copy or direct
`model-allowlist.ts`) is auto-discovered and registers the same plugin ID twice.
Delete those, then run `opencode service restart` — a plain `reload` can report
a stale catalog.

## Policy semantics (`config.json`)

- `policies` is keyed by `providerID`. `enabled` non-empty = whitelist (only
  listed IDs active, including future models disabled); `enabled: []` =
  blacklist; `disabled` always wins in both modes. `limits` are downward-only
  ceilings on `context` and `input`.
- Shipped: only `openai`, with the four stable aliases at `272000` / `272000`.
  Providers without a policy — including `opencode-go` — are untouched by a
  policy: its catalog originals stay uncapped, while the plugin-owned
  `familyAliases` rules cap `deepseek-flash-latest` / `hy-flash-latest` at
  `limit.context` `300000` (`input` inherited from the target).
- The plugin-owned family aliases are in `familyAliases` (see below), not in
  global config; keep them in the OpenAI policy's `enabled` list so they stay
  selectable.
- `worker` is a separate top-level key, not a policy: the two `provider/model`
  targets, `limit.context` `300000`, the configurable `minutesBefore` buffer
  (shipped `15`), and an **optional** `schedule` object (`timezone: "UTC"`,
  `days`, `windowsUtc`, `minutesBefore`) used only as a fallback when runtime
  `peakRules` have no rule for the target. Runtime model data
  (`https://ocgo-pricing.all-the.rest/data/latest.json`) is primary: its
  `peakRules` are selected generically by mapping the configured off-peak target
  ID to a rule key. With neither a runtime rule nor an explicit schedule there
  is no default — both aliases keep one stable target.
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

## Family latest aliases (`familyAliases`)

The top-level `familyAliases` block has `quotaUrl` (same tracker document as
`worker.rulesUrl`) and `families`, keyed `providerID/family`. Shipped rules:

```jsonc
"openai/gpt-luna":  { "alias": "luna-latest-272", "name": "Luna latest (272k)",
                      "versionPattern": "^gpt-(?<version>\\d+(?:\\.\\d+)?)-luna(?:-(?!healthcare(?:-|$)).*)?$",
                      "limit": { "context": 272000, "input": 272000 },
                      "settings": { "reasoningEffort": "xhigh" } }
// openai/gpt-terra -> terra-latest-272, same 272000/272000 caps
// openai/gpt-sol -> sol-latest-272, same 272000/272000 caps (no settings override)
// openai/gpt-astra -> astra-latest-272, same 272000/272000 caps (no settings override)
// opencode-go/deepseek-flash -> deepseek-flash-latest, context capped 300000
// opencode-go/hy-flash -> hy-flash-latest, context capped 300000 (input inherited)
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

All six aliases are created in `ctx.provider.transform` by copying the
chosen catalog definition and overlaying name/modelID, downward-only limit
ceilings and settings. OpenCode
re-applies config-declared aliases in a **late** model transform, so an alias
still present in `opencode.jsonc` would be pinned to its fixed `modelID`. The
Luna/Terra aliases were therefore migrated out of global config (backup first,
preserve unrelated JSONC); Sol/Astra exist only as plugin-owned aliases.
Root `model` and all `agents.<role>.model` entries
stay unchanged. Do not re-add any family alias to global config.

Refresh reuses the single bounded tracker fetch: at setup, then at each
rule-derived wake (maximum one-day delay). Each wake refreshes the registered
provider catalog, where family versions are sourced; no per-minute polling.
A failed fetch keeps the last rule/evidence and therefore the last target.
`ctx.model.reload()` runs only when a target changes. Setup cleanup clears the
timer. No session model switching and no `session.switchModel` anywhere.

## Example config edits

Example — optional **fallback** schedule, not a default. Runtime `peakRules` win
when present, so this applies only when the model data has no rule for the
configured off-peak target; with neither source there is no switch. Days and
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
node --test tests/model-allowlist/*.test.mjs
opencode plugin list
opencode api get /api/model | jq -r '
  .data[] | select(.enabled == true) |
  [.providerID, .id, .name, .modelID, (.limit.context|tostring), (.limit.input|tostring)] | @tsv'
opencode api get /api/model | jq -r '
  .data[] | select(.id == "worker" or .id == "worker-300k") |
  [.providerID, .id, .name, .modelID, (.limit.context|tostring)] | @tsv'
```

`opencode plugin list` shows `model-allowlist / local`. The first `jq` filter
shows under `openai` exactly the four stable aliases at `272000`/`272000`, plus
under `opencode-go` the `deepseek-flash-latest` / `hy-flash-latest` aliases
pointing at the top stable family version, capped at `300000` context
(`input` inherited). The second shows both worker rows under
`opencode-go`, with the same `modelID` for the current applicable rule and
distinct picker names `Worker` / `Worker (300k)`; `worker-300k` is at
`300000` (`worker` shows the target's own full context). With
no runtime rule and no fallback schedule both rows show the same stable target.
There is no per-minute refresh to observe: the suite stubs the timer and checks
the scheduled wake offline.

See also `update-models/references/provider-allowlist.md` and
`update-models/references/context-caps.md` (load `update-models` by exact ID).
