---
name: Update Models
description: 'TRIGGER when the actual OpenCode model list is stale or a model is missing (e.g. a newly released free model never shows up), when asking for the models refresh/reload command, when distinguishing paid opencode-go/* vs free opencode/* model IDs — including which twin to pick when a model exists under both namespaces — or whenever a model ID is about to be written into opencode.jsonc (check twin + capability gate first); AND when the user wants to review or update their configured models ("which models should I update", "model recommendations", "check my models against the price trackers", "set all models to X", "alle Modelle auf X stellen") — the vision gate and the namespace rule apply to the user''s pick too. Cross-references the configured models with the live ocgo/cc price trackers (prices + changelog), recommends UPDATE vs KEEP, and fixes the namespace from `model-preferences.md`, never from the slug. Also when a model''s context window is far larger than the work needs and the models the config actually uses should carry a capped alias (main agents the larger cap, subagents the smaller one).'
metadata:
  opencode/autoinvoke: false
---

# Update Models — live registry and UPDATE/KEEP advice

Two jobs under one skill, because they share the same traps:

1. **Live registry** — what `opencode models` reports at this moment. Use it when
   a model is missing/stale, when the refresh command is the question, or before
   writing any model ID into `opencode.jsonc`. Detail: `references/registry.md`.
2. **Model advisor** — compare the configured models against the live price
   trackers and emit **UPDATE / KEEP** recommendations, each reason citing the
   changelog or current prices. You only **recommend**: never edit
   `opencode.jsonc` unless the user explicitly asks you to apply the changes.
   Detail: `references/pricing.md`.

Why each rule exists (retired decisions, dated snapshots) lives in
`references/notes.md`; raw endpoints in `references/data-sources.md`.

## Registry and refresh (compressed)

```sh
opencode models                    # list all available models (via background service)
opencode models | grep -i free     # free models only
opencode reload                    # refresh cached config + model list ("Configuration reloaded")
opencode service restart           # heavier reset if reload is not enough
opencode service status            # verify daemon health afterwards
```

`opencode` is the real CLI binary, installed at `~/.opencode/bin/opencode` and on
`PATH` — call it as `opencode`. There is **no** `models refresh` subcommand —
`reload` is the refresh path. The list is served by the running background service
and can lag new releases: run `opencode reload`, then re-list; if still absent,
`opencode service restart` and check `opencode service status`. Provider-prefix
gotcha, stale-cache diagnosis and the namespace detail are in
`references/registry.md`.

## Hard requirements (not preferences — never trade these away)

**Vision on every configured model.** The root `model` and each
`agents.<role>.model` must have `"image"` in `capabilities.input`. **Never
recommend a model without image input** — not as UPDATE, replacement, candidate,
or cheap fallback. A text-only configured model is **REPLACE**, full stop;
price, context, and tier do not compensate. Ban list:
`curl -sL $RAW/data/latest.json | jq -r
'.models[] | select((.capabilities.input | index("image")) | not) | .id'`.
`capabilities` is an **object** — `.capabilities | index("image")` is always
`null`.

## Namespace rule — `model-preferences.md` decides, never the slug

**Read `namespaceRule` in `~/.config/opencode/model-preferences.md` first** — that
is the standing user decision and it outranks every default. The registry lists many
models under *both* namespaces, usually at identical price — verify in the tracker,
never infer from the slug.

- **Current standing rule (since 2026-10-18): `opencode-go-only`** — every configured
  model on `opencode-go/`: the root `model` plus per-role models for
  `plan`/`general`/`build`/`explore` (configured again 2026-10-18, same-day change).
  The reason is the **standing user decision**, not a capability or price gap: the
  configured model's `opencode/` twin carries the same context and the same price
  (the configured model is $0 on both namespaces), and the rule still holds the
  move. A configured `opencode-go/<slug>` is *not* a REPLACE on namespace grounds.
- **Retired 2026-10-18: the single-root phase** — briefly (same day) the config carried
  only the root `model` with no `agents.<role>.model`; per-role models are configured
  again. Also **retired: `opencode-go-mixed`** (2026-10-16..2026-10-18) — three
  models across the roles on `opencode-go/`. Do not revive either.
- A `-free` slug suffix says nothing about namespace, price, or privacy. A configured
  id only counts as a namespace **REPLACE** when the preferences file's rule says so —
  and never in the face of the vision gate above: **capability beats namespace.**

The rule history (ZDR `opencode-go-first` until 2026-09-26, free-tier-only 2026-10-02,
one-$0-family `opencode-go-free-single` 2026-10-08, the `step-5-preview-free` removal
2026-10-15) is retired: do not revive it, see `references/notes.md`.

### Tracker privacy flags are currently unusable

While `privacyDataCaveat` is set in the preferences, the tracker's `privacy` block is
**known-wrong**: never reject, downgrade, or REPLACE over a `training: true` flag. Only
`privacy.validUntil` may still drive a decision. Drop both once the data is fixed.

## Procedure (UPDATE / KEEP)

For every configured model (root `model` plus each `agents.<role>.model`): **0.
Capability gate first.** No `image` → **REPLACE** ("text-only"), propose it nowhere.
**0b. Namespace gate next.**
Apply the `model-preferences.md` rule (above); hard capability needs override.
**0c. Privacy gate.** Caveat set → ignore `privacy.training` / `privacy.retentionDays`.
**1. Locate.** Match `id` (not `name`) in `latest.json` (`models` + `freeModels`).
**2. Availability.** Absent + `model_removed` naming it → discontinued: **REPLACE**
(same `provider`, highest available version, cite removal date); absent without one →
"not found in tracker". **3. Newer same-family version.** Group by `provider`, compare
version tokens; strictly newer ⇒ **UPDATE** (strongest signal: a `model_removed` +
`model_added` pair). No downgrades or cross-provider swaps unless asked. **4.
Price/usage drift.** `usage` is the plan's monthly **dollar allowance for that model**
(`usage[plan.id]`, e.g. `usage.go`) — **higher is better**: effective price = list ×
`priceMonthly / usage` (basis `paid`, what the subscription charges; the
credit-value `full` basis is list × `creditsMonthly / usage`). A `usage_changed`
increase is a good **KEEP** reason **for that plan**: the event's `plans[]` is
plan-scoped, so quote only the active plan's `from`/`to` — a Go-Plus-only change is
not a Go improvement. For multiple `tier` rows (e.g. Peak/Off-Peak), preserve and
report the tier: map a known workload time through each model's rules, or use its
matching row when the tier is known. If unknown/unmappable, use the highest paid
effective input across tiers for input-price comparisons and the cap, labeled as a
worst case—not actual price; use each other metric's own maximum. Never assume `Peak`
is highest. Compare paid with paid (`full` is separate credit-value context), never
read `usage` as consumption or "credits burned", and rank by **effective** price, not
list price. See `references/pricing.md` for the complete tier procedure.
Price increase → note it, check siblings. **5. Context.** Below `minUsableContext`
with a same-family
alternative meeting it → **UPDATE**. **6. New candidates.** Surface 1–3 unconfigured,
preference-meeting models as "worth trying" — all gates apply. Cross-check CC for
shared families. Inputs (config + `jq` recipe, preferences schema) and the full
procedure: `references/pricing.md`; endpoints: `references/data-sources.md`.

**Before recommending a concrete model ID for a workload that should ride
peak/off-peak windows**, check whether the plugin-owned `worker` / `worker-300k`
aliases already satisfy the need: their timing comes from runtime model data with
an explicit `config.json` fallback and no built-in default schedule. Their
reasoning effort follows the selected slot through a configurable
`low`/`medium`/`high` variant map whose default is `medium`. Never
propose changing those aliases in global config or moving root/`agents.<role>.model`
to follow a window. This is a recommendation only — never edit `opencode.jsonc`
unless explicitly asked.

## Output format

Summary first (e.g. "KEEP" or "REPLACE needed"), then one row per configured model
(root `model` as role `default`; `plan`, `general`, `build`, `explore` when
configured):

```
| Configured model         | Role    | Verdict  | Reason (from changelog / prices) |
|--------------------------|---------|----------|----------------------------------|
| opencode-go/<current>    | default | KEEP     | caps [text,image]; cheapest vision-capable, ctx meets pref |
| opencode-go/<current>    | plan    | KEEP     | caps [text,image]; per-role model matches the namespace rule |
| opencode-go/<text-only>  | build   | REPLACE  | input [text] → violates vision requirement, price irrelevant |
| opencode-go/<oldver>     | general | UPDATE → opencode-go/<newver> | <Family>-<newver> added 2026-08-14; meets ctx pref |
```

Then "Optional new candidates" — vision-capable only, one line each, every reason tied
to a changelog event or current-price fact.

## Variants — allowed, distinct from context-cap aliases

Variants are allowed and configurable. `variant` is its own `AgentConfig`
field; do not encode it in the model ID (set `model` to the catalog model under
the chosen provider plus a supported variant, not a `#<variant>` suffix). Not
every model has variants — check the `models` tool (`query` + `all: true`) before
configuring one. The repo plugin's worker aliases carry a configurable
`low`/`medium`/`high` map keyed by the selected target slot, with `medium` as
the default; a manual pick stays possible via `/model` variant cycling or a
per-call qualified reference (`opencode-go/worker#low`,
`opencode-go/worker#medium` or `opencode-go/worker#high`). Configure that map in
the plugin's `config.json`, never in global config (hidden `repo-plugins` skill).

**Capping a window.** A window far larger than the work needs compacts late and lets
the transcript drift. Cap it with an **alias** — `providers.<provider>.models.<id>-<cap>k`,
same catalog `modelID`, only `limit.context` lower (recipe, inherited fields and the
measured evidence: `references/context-caps.md`); plugin-owned aliases such as
`opencode-go/hy-flash-300k` are the exception — global config may reference them
as `model` strings but must not define them under `providers.*.models`. Only for the models the config
actually selects; main agents (`plan`, `build`) take the larger cap, subagents the
smaller one, a single cap for all agents is allowed when the user asks for one
default, and a main agent that must also serve as a subagent keeps `mode: all`.
Downward only; a context cap is an alias, not a model variant.

**Provider allowlist.** V2 has no native model allowlist: a config-only
`disabled: true` denylist lets new catalog models back in. A fail-closed picker
needs a local plugin (`ctx.model.transform` + `editor.update(..., draft.enabled =
false)`, never `editor.remove()` — issue #63100). The per-provider policy
mechanism lives in `.agents/plugins/model-allowlist/config.json` under
`policies`: one independent policy per `providerID`; providers without a policy
are untouched. Only `openai` is configured, with the four stable aliases
(forwarding via `modelID` to the real OpenAI models), their 272k caps, and all
other/future OpenAI models disabled.
`opencode-go` is intentionally not configured and stays as provided (restrict
it in the web interface instead). Roles are untouched. Template, config
snippet, white/blacklist recipe, verification and a prompt for new devices live
in `references/provider-allowlist.md` (`.agents/plugins/model-allowlist/`,
including its installation README; loaded directly via the global `plugins`
array so repo updates take effect). Re-verify after every OpenCode upgrade.

**Time-aware worker aliases (repo plugin).** The same versioned plugin owns two
plugin-owned aliases whose forwarding target follows the applicable peak/off-peak
windows read at runtime from the versioned model data's `peakRules` (mapped from
the configured off-peak target ID or the shipped `worker.ruleKey`
`deepseekv4.1flash1214`; shipped targets `opencode-go/deepseek-v4.1-flash`
off-peak / `opencode-go/hy4-flash` peak); an explicit `config.json` schedule is a
fallback only and there is no built-in default schedule — with neither source
both aliases keep the off-peak target. They are the stable choice for a worker
workload, so the user does not switch models manually, and they are **not**
declared in global `opencode.jsonc` (the overlay would pin their target).
Installation and verification: the hidden `repo-plugins` skill (load by exact
ID); cap and target detail: `references/context-caps.md`.

## Applying changes (only when the user asks)

Update the root `model` and/or the matching `agents.<role>.model` line(s) the user
named; per-role models are configured again for `plan`/`general`/`build`/`explore`,
so do not assume the root is the only model line. Set or remove `variant` only as
requested, and verify it is supported by that model; namespace rule on every touched
line. Refresh the trailing
`// updated: <date>` comment on a changed line; call out an assignment older than the
latest relevant changelog entry as stale. Keep JSONC valid (trailing `,` only before
another property; `//` comments only) and touch nothing but `model` + comment — except
a `description` now wrong about the *namespace*; never write "training: true" into one
while the caveat stands. **Restart the background service afterwards**
(`opencode service restart`), then `opencode service status`.
