---
name: Repo Plugins
description: 'TRIGGER when installing, configuring, updating or verifying the repo-loaded OpenCode model-policy plugin on a device: absolute plugins array path, no machine copy/symlink, service restart, modular provider allowlist, latest family aliases, and configurable capped variants.'
metadata:
  opencode/autoinvoke: false
---

# Repo Plugins — install and use the versioned model policy plugin

The repo owns one OpenCode plugin: `.agents/plugins/model-policy/`.
It has two independent modules, provider allowlist/limits and alias
generation, but one entrypoint and deterministic order. The details
and migration are in [plugin README](../../plugins/model-policy/README.md)
and [references/details.md](references/details.md).

## Install or migrate

```jsonc
// ~/.config/opencode/opencode.jsonc
"plugins": [
  "/absolute/path/to/agents-skills/.agents/plugins/model-policy"
]
```

Local paths must be directories. Replace both old `model-allowlist` and
`model-300k` entries; remove stale auto-discovered copies and direct .ts
files, never load old and new IDs together. Keep unrelated config unchanged.
If root/agent references still use `-300k`, retain that cap by setting
`{"contextCap": 300000}` externally, or with user approval migrate affected
references to `-350k` (or the configured suffix). Back up JSONC first.
Never declare generated alias definitions under `providers.*.models`:
the late overlay pins forwarding. Restart and verify, do not edit a remote
device unless asked.

## External config

`~/.config/opencode/model-policy.json` (XDG supported), or absolute file
via service environment `OPENCODE_MODEL_POLICY_CONFIG`:

```json
{
  "contextCap": 350000,
  "modules": { "allowlist": true, "aliases": true }
}
```

350000 is default; suffixes are derived. `providerIDs` scopes direct
aliases, labels and shared-cap Go families. Optional `policies` replaces
the bundled policy map; never assume omission preserves a provider. Invalid
explicit config or invalid default-file content leaves the bundled
allowlist only, no aliases. Both modules false means no hooks or fetch.
Allowlist alone with default OpenAI whitelist hides native models because
those aliases do not exist; re-enable aliases or explicitly configure
permitted native IDs, never silently substitute uncapped sources.

## Deterministic model pipeline

Resolve family targets from native catalog first, check alias permission
before materialization, materialize aliases with exact downward caps,
apply latest-only visibility when allowlist enabled, then add nonduplicate
direct caps. Final model transform enforces allowlist/limits and creates
nothing. Do not reorder arbitrarily. No poll, session switch or reload.
Default OpenAI policy whitelists exactly four fixed 272k aliases; it never
raises native context/input. Shared Go family aliases and direct variants
derive the configured cap (350k default) and retain forwarding/cost/variants.
Originals remain selectable except when policy visibility excludes them.

## Verify

```sh
node --test tests/model-policy/*.test.mjs
opencode service restart
opencode plugin list
opencode api get /api/model | jq -r '
  .data[] | select(.enabled == true) |
  [.providerID, .id, .name, .modelID, (.limit.context|tostring), (.limit.input|tostring)] | @tsv'
```

Expected with shipped settings: one `model-policy / local` entry; four
OpenAI aliases (Luna/Terra/Sol/Astra 272000 context/input, if available),
three Go family aliases (DeepSeek Flash, Hy Flash, Muse Ember, 350000
context ceiling), no duplicate direct same-cap alias. Other qualifying
Opencode/Go catalog originals get one cap alias. Actual configured cap,
provider scope, module switches and source limits determine results.
