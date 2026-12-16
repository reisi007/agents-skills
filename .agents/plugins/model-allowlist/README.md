# model-allowlist — installation and operation

A local OpenCode V2 plugin with three independent, config-driven jobs:

1. **Allowlist policies** — one per provider, with downward-only caps.
2. **Family latest aliases** — seven family rules (seven active stable picker
   aliases) that forward to the highest *stable numeric version* of one family
   in one provider's catalog and hide strictly older concrete versions.
3. **Time-aware `worker` aliases** — two aliases that follow a runtime peak
   rule.

`config.json` here is the source of truth for all three. This plugin is loaded
from the versioned repo; `git pull` updates code and config together.

## Install (every device)

Point the global `plugins` array at this **directory** (absolute path, adjusted
per device); remove any stale `~/.config/opencode/plugins/…` copy or direct
`.ts` file so the plugin ID is not registered twice. Restart the service — a
plain `reload` can report a stale catalog:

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
opencode plugin list          # model-allowlist, model-300k, model-fallback / local
```

The four versioned files are:

```text
index.ts     ← plugin wiring, family selection/transforms, scheduled wakes
policy.mjs   ← pure allowlist, worker rules and version selector (node --test)
config.json  ← policies, worker targets/variants, family rules (edit this)
README.md    ← this file; full setup detail: hidden `repo-plugins` skill
```

## Configuration (`config.json`)

### `policies` — per-provider visibility and caps

Keyed by `providerID`; absent provider = completely untouched. `enabled`
non-empty means whitelist, empty means blacklist, `disabled` always wins.
`limits` lower existing numeric `context`/`input` only — never raise or invent
a limit. The shipped `openai` whitelist keeps exactly the four 272k aliases and
disables every other OpenAI model (including future ones). There is deliberately
**no 1M OpenAI alias or variant**: catalog models advertising 1M/500k windows are
disabled, and the four aliases cap both `context` and `input` to 272000 even when
their target advertises more. `opencode-go` has no policy: its catalog models
and the automatic 300k aliases from the `model-300k` plugin stay as configured,
except that configured family rules hide strictly older concrete versions
(latest-only visibility below).

### `familyAliases` — stable latest aliases

Seven rules, keyed `"providerID/family"`:

| Key | Alias (picker ID) | Picker name | Cap |
|---|---|---|---|
| `openai/gpt-luna` | `luna-272k` | Luna (272k) | context/input 272000 |
| `openai/gpt-terra` | `terra-272k` | Terra (272k) | context/input 272000 |
| `openai/gpt-sol` | `sol-272k` | Sol (272k) | context/input 272000 |
| `openai/gpt-astra` | `astra-272k` | Astra (272k) | context/input 272000 |
| `opencode-go/deepseek-flash` | `deepseek-flash-300k` | DeepSeek Flash (300k) | context 300000 |
| `opencode-go/hy-flash` | `hy-flash-300k` | Hy Flash (300k) | context 300000 |
| `opencode-go/muse-ember` | `muse-ember-300k` | Muse Ember (300k) | context 300000 |

Each rule carries `alias`, `name`, a `versionPattern` (a regex with a named
`version` group) and optional `limit` / `settings` overlays. A rule may also
carry `disabled: true`; no shipped rule is disabled. The shipped
`opencode-go/hy-flash` rule is enabled and plugin-owned: `hy-flash-300k`
(label `Hy Flash (300k)`, currently forwarding to Hy4) is the fixed 300k
Hy default for root/agents — it does **not** follow the `worker` schedule.
Global config may reference `opencode-go/hy-flash-300k` as a `model` string,
but must not define that alias under `providers.*.models` (the late config
overlay would pin its `modelID`). `model-300k` creates the other per-model
`-300k` aliases; because this active family alias covers `hy4-flash` by target
ID, no duplicate direct `hy4-flash-300k` row is planned. All `-300k` aliases
are plugin-owned and are never declared manually in global config. The four OpenAI
rules and the three Go rules carry caps; no OpenAI rule carries a
`settings` overlay. The OpenAI rules cap `limit.context`
**and** `limit.input` (272000 each); the Go rules cap `limit.context` only
(300000), so their `input` stays the target's own. `output` stays inherited
everywhere. The OpenAI patterns exclude `-healthcare` harness variants, so a
same-version healthcare model never ties with the bare model. Add another
family by adding one key — no plugin code change is needed.

Selection, in order:

1. **Catalog only** — candidates must be in the *registered provider catalog*
   (`editor.get(providerID).models`), with `family` and `status` from that
   catalog, `id === modelID`, `type: chat`, enabled. Config aliases and worker
   aliases are not versions and are excluded. A provider absent from the
   active provider list contributes nothing.
2. **Provider/family scope** — a candidate from another provider is never
   selected. `openai/gpt-luna` never forwards to `opencode-go/gpt-6-luna`.
3. **Version from ID, never `release_date`** — the rule's pattern extracts a
   numeric tuple: `gpt-6-luna` → `[6]`, `gpt-6.1-terra` → `[6,1]`,
   `gpt-6.2-sol` → `[6,2]`, `gpt-6.3-astra` → `[6,3]`,
   `deepseek-v4.1-flash` → `[4,1]`, `hy4-flash` → `[4]`. Hy5 outranks Hy4;
   DeepSeek v5 outranks v4.1; gpt-6.1 outranks gpt-6.
4. **Stable over prerelease** — `preview`/`alpha`/`beta`/`rc`/`experimental`
   IDs or catalog status rank below `active`/`stable`/`final` candidates. If
   there is no stable candidate, nothing is auto-selected: the last valid
   target is kept and a diagnostic is logged. `deprecated` candidates are
   excluded.
5. **Free** — allowed only inside the same provider/family, and only with
   *positive* `unlimited: true` / `quota: "unlimited"` evidence in the tracker
   document. Unknown or limited quota is excluded with a diagnostic. On a
   version tie, an unlimited-free route beats a paid one. The shipped tracker
   has no such evidence, so no Free route is currently eligible. The existing
   `worker`/`worker-300k` never-forward-to-Free guard is unchanged.
6. **Fail closed** — unknown/ambiguous IDs (no numeric `version` group or
   pattern mismatch), an ambiguous top version, a missing catalog definition
   or an unavailable provider all keep the last valid target and log why. A
   family with exactly one eligible candidate still gets its alias.

The alias definition is a copy of the chosen catalog model (capabilities,
variants, cost, settings, limits), with only the rule's name, forwarding
`modelID`, downward-only cap ceilings and settings overlaid. Replaying a
changed target starts from fresh catalog metadata, so nothing stale survives
a switch.

**Latest-only visibility.** When a rule resolves an unambiguous latest stable
target in the current catalog, older stable versions and prerelease or
deprecated candidates of that provider/family (`id === modelID`, matching
`versionPattern`, chat) are set `enabled: false`; the selected latest concrete
source stays enabled with its full context window. Stable same-version route
variants (for example a paid/free or pattern-excluded sibling) stay as they
are; aliases and context-capped aliases stay selectable, and families without
a configured rule are never touched. Unknown-status versions remain visible
unless their IDs explicitly mark a prerelease. Missing, stale, no-stable or
ambiguous selections also fail open: the alias keeps its last valid target and
no candidate is hidden. Provider allowlist policies still win (the shipped
OpenAI whitelist keeps all concrete OpenAI models hidden and exposes only the
four 272k aliases). When a family advances, the alias retargets and previous
or nonstable concrete candidates become hidden. `worker` / `worker-300k` are
re-enabled on every transform and remain functional even when their configured
target is now a hidden older concrete model; `model-300k` skips hidden
candidates, so they cannot generate a stale capped alias.

### Data source and refresh

Version selection uses the **registered provider catalog** only — the same
`Model.Info` records OpenCode already loads from models.dev — so no extra
models.dev request is needed and no model is invented from an ID. The one
network source is `https://ocgo-pricing.all-the.rest/data/latest.json`
(`familyAliases.quotaUrl`, equal to `worker.rulesUrl` by default): its
`peakRules` drive the worker switch and its `freeModels` are checked for
*positive* unlimited evidence. The tracker has no explicit unlimited field
today; most free models are short-lived/quota-bearing and belong to provider
`opencode`, not `opencode-go` — they are excluded, not guessed.

Fetches use `AbortSignal.timeout(5000)`. One fetch happens at setup; later
wakes follow the worker rule's real boundaries (with a maximum one-day delay).
Each wake refreshes the registered provider catalog so newly available family
versions can be selected. There is **no per-minute polling**. A failed fetch
keeps the last rule and last quota evidence; the model listing reloads only
when a computed target actually changes. Setup cleanup clears the timer.

### Why these aliases are plugin-owned

OpenCode applies config-declared model overrides in a **late** model transform,
after external plugin transforms. A plugin therefore cannot change the
`modelID` of an alias still declared in global `opencode.jsonc`. All active
family aliases are created in `ctx.provider.transform` and must **not** be
declared under `providers.*.models` in global config. The Luna/Terra aliases
have been migrated: their fixed definitions were removed from the global
config; Sol/Astra exist only as plugin-owned aliases from the start. The
plugin owns all four with the same 272000 context/input caps and picker
names. Keep an empty `providers.openai: {}` entry so the provider
stays active — it declares no `modelID`. Root `model` and every
`agents.<role>.model` are untouched by this plugin (they may reference a
plugin-owned alias ID such as `opencode-go/hy-flash-300k`, but global config
must not define plugin-owned aliases under `providers.*.models`). The Go
aliases likewise exist only in this plugin — no global alias definitions.

## `worker` block

`worker.targets` are two `provider/model` strings (shipped:
`opencode-go/deepseek-v4.1-flash` off-peak, `opencode-go/hy4-flash` peak —
direct catalog IDs; `worker-300k` caps whichever model is active).
Neither may be a `*-free` model; the guard throws in either slot.
`worker.limit.context: 300000` applies only to `worker-300k`.
`minutesBefore: 15` is a configurable policy buffer, not a fixed switch time.
`rulesUrl` is fetched at setup and at each wake (5 s abort timeout).
`schedule: {}` is an optional fallback only: runtime `peakRules` win, and
with neither source there is no switch. The shipped `worker.ruleKey`
(`deepseekv4.1flash1214`, the current tracker key) selects the rule directly,
overriding the normalized off-peak target ID.

At setup the plugin normalizes the off-peak target ID (or uses `ruleKey`
when configured; shipped: `deepseekv4.1flash1214`), looks it up in
`peakRules` and accepts only UTC rules
with valid day/window pairs. Windows are `[start, end)`; the leading buffer is
subtracted from the start (15 → 00:45). Wakes are scheduled at the next
state change (buffer start, exclusive end, day change), clamped to 1 s–24 h.
A successful document with no rule clears the runtime rule; a failed fetch
keeps the last one. Each wake refreshes the provider catalog; the model
listing is reloaded only when a forwarding target changes.

### Worker reasoning variants

`worker.variants` maps stable IDs `low`/`medium`/`high` to per-slot reasoning
efforts; `defaultVariant: "medium"` writes the mapped effort into base
`settings.reasoningEffort` (core treats a variant literally named `default`
as "no variant"). IDs never change when the target switches; only efforts do.
Missing/invalid entries are ignored. Manual selection: `/model` or
`opencode-go/worker#low|medium|high`.

## Verify

```sh
node --test tests/model-allowlist/*.test.mjs
/home/dev/.local/bin/ratchet check --no-ratchet
opencode api get /api/model | jq -r '
  .data[] | select(.enabled == true) |
  [.providerID, .id, .name, .modelID, (.limit.context|tostring), (.limit.input|tostring)] | @tsv'
```

Expected: the four OpenAI aliases (`luna-272k`, `terra-272k`,
`sol-272k`, `astra-272k`) all at `272000/272000`, forwarding to
the highest stable `gpt-luna`/`gpt-terra`/`gpt-sol`/`gpt-astra` catalog
version; the active Go family aliases `opencode-go/deepseek-flash-300k`,
`opencode-go/hy-flash-300k` (label `Hy Flash (300k)`, currently forwarding to
Hy4, the fixed plugin-owned 300k default) and
`muse-ember-300k` forwarding to the highest stable family version, plus the
`model-300k` per-model aliases across both `opencode-go` and `opencode` such
as `subq-savant-1.4-free-300k` and `opencode/muse-ember-1.1-free-300k` (no
duplicate direct `hy4-flash-300k` row: `hy-flash-300k` already covers
`hy4-flash` by target ID); `worker` /
`worker-300k` sharing one target (`deepseek-v4.1-flash` off-peak,
`hy4-flash` peak per the `deepseekv4.1flash1214` rule), distinct names,
capped only on `worker-300k`; even if a newer family version hides one of
those concrete targets, both worker aliases remain enabled. With multiple
versions in the catalog only the selected latest concrete source of each
`opencode-go` family (plus same-version routes and unrelated families) is
enabled; strictly older versions are hidden. Global config may reference
`opencode-go/hy-flash-300k` but must not define it under
`providers.*.models`. Reloads are covered by the offline unit suite (no
network, no real waits). After any config edit: `opencode service restart`.
