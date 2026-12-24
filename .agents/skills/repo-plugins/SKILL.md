---
name: Repo Plugins
description: 'TRIGGER when installing, configuring, updating or verifying the repo-loaded OpenCode plugins on a device: absolute plugins array path, no machine copy/symlink, service restart, the model-allowlist OpenAI policy and family aliases, the model-300k capped aliases, and the model-fallback quota fallback chains.'
metadata:
  opencode/autoinvoke: false
---

# Repo Plugins — install and use the versioned OpenCode plugins

The repo owns plugins under `.agents/plugins/`, loaded from the versioned repo:
`git pull` updates code and config, with no machine copy or symlink. This hidden
skill is loaded by exact ID during setup; three plugins are shipped:
`model-allowlist` (policies, family aliases), `model-300k` (automatic capped
aliases and label normalization) and `model-fallback` (quota/budget fallback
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
plugin-owned aliases. Root and all agent model assignments were not changed.
One bounded tracker fetch at `quotaUrl` supplies free-quota evidence before
the provider transform; there is no polling, periodic wake or reload. A failed
fetch keeps the last valid state and logs a diagnostic. Detail:
`references/details.md` and the plugin README.

## Capped aliases for large models (`model-300k`)

`.agents/plugins/model-300k/` creates one picker alias for every non-disabled
model of each configured provider (`opencode-go` and `opencode`) whose
`limit.context` is above the `300000` cap in its `config.json`. Alias IDs get
`-300k`; labels get ` (300k)` after stripping word `latest`, dotted and
standalone versions (`V4.1`, `GPT-5`), versions attached to a letter word
(`Hy4.1` → `Hy`), release stamps (`1214`) and compact family markers (`Hy4`).
One-letter identity names such as `o3`, Free and Contributor tiers are
preserved; `Hy4.1 flash` and stale `Hy. flash (1M)` normalize to `Hy Flash`.
Free models are included. Two dedupe rules apply per provider: no alias when
its ID already exists in that provider, and no alias when another static capped
alias of the same provider already forwards to the same target model ID (e.g.
model-allowlist's `deepseek-flash-300k` covering `deepseek-v4.1-flash`, and the
active family alias `hy-flash-300k` covering `hy4-flash`, so no duplicate direct
`hy4-flash-300k` alias is planned); an alias in one provider never suppresses a
same-ID model in the other. Per-model rows include
`opencode/muse-ember-1.1-free-300k`. Uncapped catalog originals of
`opencode-go` and `opencode` get display-only `<sanitized name> (<window>)`
labels (e.g. `DeepSeek Flash (1M)`, `Hy Flash (1M)`, `MiMo-Flash Free (200k)`);
no model ID or limit changes. All `-300k` aliases are plugin-owned and must
never be declared manually in global config. The plugin only touches
`ctx.provider.transform`: no fetch, timer, model transform or session switch.
Detail: `.agents/plugins/model-300k/README.md`.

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

## Change procedure

1. Edit `config.json` (family rules for `model-allowlist`; chains, error types,
   cooldowns for `model-fallback`) in the repo, not a machine copy.
2. Restart the service: `opencode service restart`.
3. Run the unit suites and the `jq` checks below; report what changed. The
   suites cover alias selection and fallback policy offline — there is no poll
   interval to observe. After any config change, restart and verify; never edit
   global config or touch a remote device unless asked.

```sh
node --test tests/model-allowlist/*.test.mjs tests/model-300k/*.test.mjs tests/model-fallback/*.test.mjs
opencode plugin list
opencode api get /api/model | jq -r '
  .data[] | select(.enabled == true) |
  [.providerID, .id, .name, .modelID, (.limit.context|tostring), (.limit.input|tostring)] | @tsv'
```

Expected: `opencode plugin list` shows `model-allowlist / local`,
`model-300k / local` and `model-fallback / local`; the four OpenAI aliases at `272000/272000`, the three active Go
family aliases (`deepseek-flash-300k`, `hy-flash-300k`, `muse-ember-300k`) forwarding to the top
stable family version at `300000` context (`input` inherited), the
`model-300k` per-model `-300k` rows and normalized labels (`Hy Flash (1M)`);
`model-fallback` logs `model-fallback: …` lines on a quota failure and
`node --test` covers its chain/cooldown policy.

Expected results and example config edits: `references/details.md`; full
operational detail: `.agents/plugins/model-allowlist/README.md` and
`.agents/plugins/model-fallback/README.md`.
