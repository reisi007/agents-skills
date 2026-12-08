---
name: Repo Plugins
description: 'TRIGGER when installing, configuring, updating or verifying the repo-loaded OpenCode plugins on a device: absolute plugins array path, no machine copy/symlink, service restart, the model-allowlist OpenAI policy and the time-aware worker aliases.'
metadata:
  opencode/autoinvoke: false
---

# Repo Plugins — install and use the versioned OpenCode plugins

The repo owns plugins under `.agents/plugins/`, loaded from the versioned repo:
`git pull` updates code and config, with no machine copy or symlink. This hidden
skill is loaded by exact ID during setup; the shipped plugin is `model-allowlist`.
Extended detail lives in [`references/details.md`](references/details.md).

## Install (per device)

```jsonc
// ~/.config/opencode/opencode.jsonc
"plugins": ["/absolute/path/to/agents-skills/.agents/plugins/model-allowlist"]
```

Configured local paths must be directories. Remove stale copies —
`~/.config/opencode/plugins/openai-allowlist/` or `openai-allowlist.ts` (also an
older `model-allowlist/` copy or direct `model-allowlist.ts`): auto-discovery
would register the ID twice. Restart the service; a plain `reload` can report a
stale catalog:

```sh
opencode service restart
opencode plugin list          # model-allowlist / local must appear
```

## What `model-allowlist` does

`.agents/plugins/model-allowlist/config.json` is the versioned source of truth.
Only `openai` has a policy: a whitelist of the two stable OpenAI aliases, each
capped at `limit.context` / `limit.input` = `272000`; every other — including
future — OpenAI model is disabled. Providers with no policy (including
`opencode-go`) are untouched. No `*-free` target; root and every
`agents.<role>.model` stay on the configured 300k alias.

## Time-aware worker aliases

`worker` and `worker-300k` share one underlying target at a time, so the user does
not watch peak/off-peak pricing windows. The applicable windows are read at
runtime from the versioned model data
(`https://ocgo-pricing.all-the.rest/data/latest.json`): `peakRules` is selected
generically by mapping the configured off-peak target's ID to its rule key — no
schedule is hardcoded in the plugin or tailored to one provider/model. An
explicit schedule in `config.json` is a **fallback** used only when that runtime
data has no rule. There is no default schedule: with neither runtime data nor an
explicit schedule both aliases keep one stable target and do not switch. The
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

## Usage prompts

- "Use `worker` for the long background analysis; it follows the current
  applicable rule on its own."
- "Use `worker-300k` when a 300k context budget matters and the rest should be
  compacted early."
- "Which model are `worker` and `worker-300k` forwarding to right now?" — answer
  from the `jq` output below, not from global config.

## Change procedure

1. Edit `config.json` (targets, cap, variant map, optional fallback schedule) in
   the repo, not a machine copy.
2. Restart the service: `opencode service restart`.
3. Run the unit suite and the `jq` checks below; report what changed. The suite
   covers the scheduled wakes offline — there is no poll interval to observe.
   After any config change, restart and verify; never edit global config or
   touch a remote device unless asked.

```sh
node --test tests/model-allowlist/*.test.mjs
opencode plugin list
opencode api get /api/model | jq -r '
  .data[] | select(.enabled == true) |
  [.providerID, .id, (.limit.context|tostring)] | @tsv'
opencode api get /api/model | jq -r '
  .data[] | select(.id == "worker" or .id == "worker-300k") |
  [.providerID, .id, .name, .modelID, (.limit.context|tostring)] | @tsv'
```

Expected results and example config edits: `references/details.md`; full
operational detail: `.agents/plugins/model-allowlist/README.md`.
