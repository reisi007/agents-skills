# Provider allowlist — OpenAI: stable aliases at 272k

Standing user decision (2026-12-07), to re-apply on **every device at initial
setup** (see `agent-config` §5). Scope of the standing aliases: the **OpenAI
model picker**. The root `model` and every `agents.<role>.model` stay on the
configured 300k alias; `namespaceRule: opencode-go-only` in
`model-preferences.md` is unchanged. The local plugin is **provider-scoped by
configuration**: only providers with a policy are touched; `opencode-go` has
none, so its catalog models stay untouched by any policy — its 300k aliases
are the plugin-owned `*-300k` family aliases from the `familyAliases` rules
plus the per-model aliases from the `model-300k` plugin.

The same versioned plugin also owns two **time-aware** aliases, `worker` and
`worker-300k` (issue #59): both forward to the same target at any moment, chosen
by the applicable peak/off-peak rule (shipped targets:
`opencode-go/deepseek-v4.1-flash` off-peak, `opencode-go/hy4-flash` peak).
The windows come from runtime `peakRules`
in the versioned model data, selected generically by mapping the configured
off-peak target's ID to its rule key or directly via the shipped
`worker.ruleKey` (`deepseekv4.1flash1214`); an explicit `config.json` schedule is a
fallback only, and with neither source both aliases keep the off-peak target. The
leading buffer is a configurable policy parameter (shipped 15 minutes). The same
`worker` block also carries a generic variant map: the stable IDs `low`,
`medium` and `high` map to a reasoning effort per target slot, `medium` is the
default, and a manual pick via `/model` variant cycling or a qualified ref
(`opencode-go/worker#low`, `opencode-go/worker#medium`,
`opencode-go/worker#high`) stays possible — configured in `config.json`, never
in global config.
`worker-300k` only adds `limit.context: 300000`. This is **alias forwarding
inside the plugin**, not a global model switch: root and every
`agents.<role>.model` stay on the configured 300k alias. Targets and cap live
under the top-level `worker` key in `.agents/plugins/model-allowlist/config.json`,
with the optional fallback schedule in `worker.schedule`; the aliases must **not** be
declared in global `opencode.jsonc` (that overlay runs after plugin transforms
and would pin their `modelID`). See the plugin README for details and checks.

## Rule

- Four **stable** aliases: their IDs never change; the plugin-owned alias
  definition copies the selected catalog model's `modelID`. Upgrading means
  nothing here: the plugin re-selects the newest stable version of each family
  on every catalog refresh (see `familyAliases` in the plugin README). Do not
  pin a target by declaring the alias in the global config.
- Cap: `limit.context: 272000` and `limit.input: 272000` on all four aliases.
  272,000 is the **target context length** here: beyond it the cost doubles, so
  this is a client-side budget, not a provider-enforced window. The catalog
  inputs (922000 in today's catalog) exceed it and are lowered together with
  the context. `limit.output: 128000` is inherited. Alias, not variant,
  downward only — see `references/context-caps.md`.
- **OpenAI-only fail-closed filter**: the local plugin disables every OpenAI
  model not on the allowlist, including models published later. Providers
  without a policy — currently all but `openai` — are untouched. No
  `disabled: true` denylist in `opencode.jsonc` is needed. There is deliberately
  no 1M OpenAI alias or variant: 1M catalog models stay disabled and the four
  aliases cap `context`/`input` to 272000 even when targets advertise more.
  The versioned plugin (plus its installation README): `.agents/plugins/model-allowlist/`.
- `.agents/plugins/model-allowlist/config.json` is the source of truth for the
  **plugin decision** and for the alias definitions themselves: one entry per
  provider under `policies`, its model keys and its caps, plus one
  `familyAliases` rule per latest alias. The global `opencode.jsonc` declares
  **no** alias entries for `openai` — only the empty `"openai": {}` entry that
  keeps the provider active (a config-declared alias would be re-applied after
  the plugin transform and pin its `modelID`). Ours configures only `openai`:
  `enabled` holds the four stable alias IDs, `disabled: []`, and all four
  aliases capped at `context: 272000, input: 272000` — the same caps as in the
  `familyAliases` rules.
- White/blacklist are config edits there, not code edits (see below).
  Re-verify after every OpenCode upgrade and when the catalog changes — a
  plugin API change can silently break a transform.

## Selection semantics (`config.json`)

- `policies` is keyed by `providerID`; model keys inside a policy are plain
  model IDs. `editor.list()` is called with no argument to discover models,
  then each model's provider selects its policy. **No policy = untouched**:
  the model is never passed to `editor.update` and keeps its catalog limit.
- **`enabled` non-empty = whitelist** for that provider: only its listed model
  IDs remain active; every other model of that provider, including future
  ones, is disabled. This is the shipped OpenAI mode.
- **`enabled` empty = blacklist** for that provider: all other models of that
  provider remain active; only IDs in `disabled` are hidden.
- **`disabled` always wins** in both modes, within its provider.
- **`limits`** are per provider and per model: downward-only `Math.min`
  ceilings on `limit.context` and `limit.input`; unlisted models are untouched.
- `opencode-go` is intentionally not configured here: restrict it in the web
  interface instead. Its uncapped originals, the plugin-owned 300k `*-300k`
  family aliases and the per-model aliases from `model-300k` stay selectable.

## Why a plugin, not V1 `whitelist` or config-only (verified 2026-12-07, v2.4.5)

The V1-style `provider.<id>.whitelist` / `enabled_providers` snippet that still
circulates is **not** effective in V2: with a whitelist in the global config,
`/api/model` still listed every OpenAI model.

- The V2 normalizer drops `whitelist`/`blacklist` as "accepted but unsupported":
  [issue #49986](https://github.com/anomalyco/opencode/issues/49986) (open) and
  the [migration guide](https://opencode.ai/v2/docs/migrate-v1#accepted-but-unsupported-fields).
  Issue #61110 ("no effect on the model picker") was closed as its duplicate.
- `models["*"]: { "disabled": true }` was proposed in PR #54372 but closed
  unmerged; wildcard overrides are still a draft PR (#63710). Local test on
  2.4.5: `"*"` disabled nothing — it displaced the config aliases instead.
- Native allowlist requests remain open: #64560 (per-provider `allow`), #61601
  (model-level policies); #44070 (`model.use`) was closed as not planned.
  `enabled_providers`/`disabled_providers` are deprecated; V2 uses `policies`.
- Config-only `disabled: true` per model is a denylist: new models arrive
  enabled. `editor.remove()` is a no-op for config-listed models (issue
  #63100). For aliases declared in global `opencode.jsonc` the config wins
  after transforms, so hiding or re-capping such an alias requires editing
  `config.json` and/or the global config; the transform is authoritative for
  catalog models not declared there. Never claim the plugin can hide a
  config-declared alias.

## Installation and day-to-day changes

The full step-by-step guide, config snippet and troubleshooting live in
`.agents/plugins/model-allowlist/README.md`. In short:

1. Add the three repo plugin directories to the global `plugins` array (absolute
   paths, adjusted per device), so updates arrive with `git pull`:

   ```jsonc
   "plugins": [
     "/absolute/path/to/agents-skills/.agents/plugins/model-allowlist",
     "/absolute/path/to/agents-skills/.agents/plugins/model-300k",
     "/absolute/path/to/agents-skills/.agents/plugins/model-fallback"
   ]
   ```

   Remove any older machine copy under `~/.config/opencode/plugins/` (either
   plugin) so the ID is not registered twice. Configured local paths must be
   directories.
2. Declare **nothing** for the aliases in `providers.openai.models` — they are
   plugin-owned; keep only the empty `"openai": {}` entry that keeps the
   provider active (see the plugin README, "Why these aliases are
   plugin-owned"). Likewise global config may reference plugin-owned alias
   IDs such as `opencode-go/hy-flash-300k` as `model` strings, but must not
   define them under `providers.*.models`.
3. `opencode service restart` — a plain `reload` can report a stale catalog.

**Forwarding** is automatic: each wake refreshes the registered provider
catalog and the plugin re-selects the newest stable `gpt-luna` / `gpt-terra` /
`gpt-sol` / `gpt-astra` version; alias names, caps, plugin and role
assignments stay untouched. There is no `modelID` to edit — declaring the
alias in the global config would pin one. **Whitelist** =
a provider's `config.json` policy has a non-empty `enabled`. **Blacklist** =
that provider's `enabled: []` plus IDs in `disabled`; `disabled` wins in both
modes. Add or disable a model by editing `config.json` only.

## Verify

```sh
opencode plugin list          # model-allowlist, model-300k, model-fallback / local
opencode api get /api/model | jq -r '
  .data[] | select(.enabled == true) |
  [.providerID, .id, (.limit.context|tostring)] | @tsv'
```

Expected: exactly four enabled `openai` rows — the four stable aliases at `272000`
each, with no 1M variant — despite **no** `disabled` entries in the config.
That is the OpenAI-scoped fail-closed proof. `opencode-go` rows are unchanged:
the uncapped originals, the three active plugin-owned `*-300k` family aliases
(`deepseek-flash-300k`, `hy-flash-300k` — `Hy Flash (300k)`, currently Hy4,
the fixed plugin-owned 300k default — and `muse-ember-300k`, capped at
300000 context in their `familyAliases` rules) and the
`model-300k` per-model aliases stay enabled (no duplicate direct
`hy4-flash-300k` row). The plugin-owned `worker` / `worker-300k` rows
also appear; both share the currently applicable target's `modelID`, and only
`worker-300k` is capped at 300000.
The policy is also unit-tested with a fake editor
(`node --test tests/model-allowlist/*.test.mjs`, CI: `Plugin tests` workflow);
re-run it after changing `config.json` or the transform.

## Paste-ready prompt for a fresh device

Example — confirm the current forwarding targets against the catalog before pasting:

```text
Apply the standing OpenAI model rule during initial setup. The four stable
aliases `luna-272k`, `terra-272k`, `sol-272k` and
`astra-272k` are plugin-owned: the `model-allowlist` plugin creates
them from its `familyAliases` rules (`openai/gpt-luna`, `openai/gpt-terra`,
`openai/gpt-sol`, `openai/gpt-astra`) and auto-forwards each to the newest
stable catalog version (today `gpt-6-luna` / `gpt-6.1-terra` / `gpt-6.2-sol` /
`gpt-6.3-astra`), capped at
`limit.context` and `limit.input` = 272000, with
no fixed `reasoningEffort` on any alias; variants are allowed and
configurable. Do NOT declare the aliases
under `providers.openai.models` in the global `opencode.jsonc` (the config
overlay runs after plugin transforms and would pin the `modelID`); keep only
the empty `"openai": {}` entry so the provider stays active. Likewise do not
define the plugin-owned `opencode-go/hy-flash-300k` alias under
`providers.*.models` — global config may reference it as a `model` string only.
Point the global `plugins` array at the three repo plugin directories
`/absolute/path/to/agents-skills/.agents/plugins/model-allowlist`,
`/absolute/path/to/agents-skills/.agents/plugins/model-300k` and
`/absolute/path/to/agents-skills/.agents/plugins/model-fallback` (absolute
paths, no copy or symlink), remove any older machine copy, and read their
READMEs for install and operation. `model-300k` creates the per-model `-300k`
aliases; `model-fallback` owns no models: it only routes a quota-exhausted
request along the chains in its own `config.json`.
The allowlist `config.json` is the source of truth for the plugin decision:
`policies.openai.enabled` holds the four alias IDs
(whitelist; empty = blacklist mode, `disabled` hides individual IDs) and
`policies.openai.limits` keeps all four at 272000. Only `openai` has a policy:
every other/future OpenAI model is disabled; there is deliberately no 1M
OpenAI alias or variant, and the four aliases cap 272000/272000 even when
targets advertise 1M. `opencode-go` models — including the uncapped
originals, the plugin-owned 300k `*-300k` family aliases and the per-model
`model-300k` aliases — stay as configured and can be restricted in the web
interface instead.
Do not touch any role assignment — root, plan, build, general and explore
stay on the configured 300k alias. Record the rule in
`model-preferences.md` (`openaiProvider`), restart the service, and confirm
`opencode plugin list` shows `model-allowlist`, `model-300k` and
`model-fallback`, and `/api/model` lists exactly those four OpenAI aliases as
enabled.
```
