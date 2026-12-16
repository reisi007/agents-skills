# model-300k — automatic capped aliases for large models

A local OpenCode V2 plugin that creates one picker alias for every enabled
model of each configured provider (`opencode-go` and `opencode`) whose context
window exceeds a configured cap, and normalizes picker labels of those same
providers. The shipped config uses a `300000` context cap; alias IDs get
`-300k` and labels get ` (300k)`. Free models are included.

`config.json` here is the source of truth. The plugin is loaded from the
versioned repo; `git pull` updates code and config together.

## Files

```text
index.ts     ← plugin wiring (provider transform only)
policy.mjs   ← pure planner/editor (node --test)
config.json  ← providerIDs, contextCap, suffixes (edit this)
README.md    ← this file
```

## Configuration (`config.json`)

| Field | Value | Meaning |
|---|---|---|
| `providerIDs` | `["opencode-go", "opencode"]` | Each listed provider's models get capped aliases and normalized labels |
| `contextCap` | `300000` | Strict threshold: `limit.context` must be greater |
| `aliasSuffix` | `-300k` | Appended to the source model ID (once) |
| `nameSuffix` | ` (300k)` | Appended to the sanitized picker name |

## How aliases are built

Every enabled model of each configured provider gets at most one capped
alias. A source model must not be explicitly disabled, belong to a provider
listed in `providerIDs`, be a real catalog model
(`id === modelID`, never an alias of an alias) and have a numeric
`limit.context > contextCap`. The alias copies the source definition and sets
`modelID` to the source, `name` to
`sanitizeName(source.name ?? source.modelID ?? source.id) + nameSuffix`,
`limit` to `{ ...source.limit, context: contextCap }` (other limits preserved)
and `enabled: true`.

`sanitizeName` removes case-insensitive word `latest`, dotted and standalone
version tokens (`V4.1`, `1.4`, `V4`, `GPT-5`), release stamps (`1214`, `1017`),
and compact embedded markers on tokens with at least two leading letters
(`Hy4` → `Hy`), then collapses repeats and trims.
Single-letter identity names such as `o3` (and `o3-mini`) are deliberately
preserved instead of being stripped. Tier/safety markers (`Free`, `Contributor`)
and special alias names (`Worker`) are protected. `DeepSeek V4.1 Flash 1214`
becomes `DeepSeek Flash`, so the alias label is `DeepSeek Flash (300k)`;
`Hy4 Flash` becomes `Hy Flash`, so its label is `Hy Flash (300k)`.

`Contributor` is a protected marker: it signals training on contributor data
and is never removed. If the catalog name drops it but the model ID carries it
(`iceman-contributor-free` shown as `Iceman Free`), it is restored before the
`tier` word (`Iceman Contributor Free`). The optional second argument to
`sanitizeName` is the model ID, read only for that marker; it is never shown
as a label itself. The marker is never duplicated.

## Label normalization

Every enabled real catalog original (`id === modelID`) of a provider listed in
`providerIDs` gets a display-only label
`<sanitized name> (<actual context window>)`: `DeepSeek V4.1 Flash 1214` with a
`1000000` context becomes `DeepSeek Flash (1M)`, `SubQ Savant 1.4 Free 1017`
with `4194304` becomes `SubQ Savant Free (4M)`, `MiMo-V2.6-Flash Free` with
`200000` becomes `MiMo-Flash Free (200k)`, and `Big Pickle` with `200000`
becomes `Big Pickle (200k)`. The window formatter uses exact multiples of
`1048576`/`1000000` (`M`) or `1000` (`k`), otherwise rounds to the nearest `k`.
`sanitizeName` strips a trailing ` (…k)` / ` (…M)` marker only so the original's
actual window can be re-appended idempotently; alias labels keep their context
variant meaning (`Hy Flash (300k)`, `Worker (300k)`). Aliases
(`id !== modelID`), disabled models, model IDs, limits, forwarding, costs and
role assignments are never touched. This also keeps hidden older concrete
models (disabled by `model-allowlist` when a family advances or a prerelease is
available) from generating a stale capped alias; the enabled latest target
keeps its family/capped alias.

## Dedupe rules (no duplicate picker rows)

Both dedupe rules apply per provider: an alias in `opencode-go` never
suppresses an alias for a same-ID model in `opencode`, or vice versa.

1. No alias when its generated ID already exists among that provider's models.
2. No alias when another capped alias of that same provider already forwards
   to the same model. Coverage is checked by target model ID, not by display
   name, so no label is authored in two places. This suppresses a second row
   for `deepseek-v4.1-flash`, whose model-allowlist family alias
   `deepseek-flash-300k` already covers it, and for `hy4-flash`, whose
   model-allowlist family alias `hy-flash-300k` (`Hy Flash (300k)`) already
   covers it — so no duplicate direct `hy4-flash-300k` alias is planned.

The root/agent 300k Hy default is the plugin-owned `hy-flash-300k` family
alias from `model-allowlist`. Global config may reference
`opencode-go/hy-flash-300k` as a `model` string, but must not define it (or
any plugin-owned alias) under `providers.*.models`.

The dynamic `worker-300k` alias is not counted as coverage: its target changes
with peak rules, so when no static alias covers a target such as `hy4-flash`,
`model-300k` still creates the static `hy4-flash-300k`. The active family
alias `hy-flash-300k` does cover `hy4-flash` by target ID, so in that case the
duplicate direct `hy4-flash-300k` row is suppressed. All `-300k` aliases are
plugin-owned and must never be declared manually in the global config.
Register this plugin after `model-allowlist` so its per-provider dedupe sees
the family aliases.

Replaying the transform is idempotent: aliases created by this plugin are
themselves excluded by those rules.

## Install

Point the global `plugins` array at this directory (absolute path), no machine
copy or symlink, then restart the service:

```jsonc
"plugins": [
  "/absolute/path/to/agents-skills/.agents/plugins/model-allowlist",
  "/absolute/path/to/agents-skills/.agents/plugins/model-300k",
  "/absolute/path/to/agents-skills/.agents/plugins/model-fallback"
]
```

```sh
opencode service restart
opencode plugin list          # model-300k / local must appear
```

## Verify

```sh
node --test tests/model-300k/*.test.mjs
opencode api get /api/model | jq -r '
  .data[] |
  select((.providerID == "opencode-go" or .providerID == "opencode") and .enabled == true) |
  [.providerID, .id, .name, .modelID, (.limit.context|tostring)] | @tsv'
```

Expected: one `-300k` row per enabled model above 300000 context of each
configured provider (`opencode-go` and `opencode`), each at `300000`, with
version-free labels and no duplicate picker names. Enabled
catalog originals of `opencode-go` and `opencode` carry normalized labels with
their real window (`DeepSeek Flash (1M)`, `Hy Flash (1M)`, `SubQ Savant Free
(4M)`, `MiMo-Flash Free (200k)`, `Big Pickle (200k)`); aliases keep their own
labels, including `(300k)` variants. Hidden older, prerelease and deprecated
concrete versions get no capped alias row.
