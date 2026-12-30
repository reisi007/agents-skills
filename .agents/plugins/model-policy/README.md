# model-policy — model visibility and capped aliases

One locally loaded OpenCode V2 plugin. Three independently configurable
modules: provider allowlist/downward-only limits, and alias generation
(family latest aliases plus automatic context-capped aliases and picker
label normalization), and optional ordered access rules. Only one directory and one plugin ID are registered.

## Installation

```jsonc
// ~/.config/opencode/opencode.jsonc
"plugins": [
  "/absolute/path/to/agents-skills/.agents/plugins/model-policy"
]
```

Use the directory, not an individual .ts file; restart with
`opencode service restart` and verify `opencode plugin list` shows
`model-policy / local` once. The entire five-file plugin directory can be
installed independently of this checkout. No machine copy/symlink is needed
for the normal repo-based installation. Configuration may live outside a
read-only plugin directory.

## Configuration

`config.json` contains the shipped provider policies and family definitions
and defaults. Overrides are read once when the plugin is set up. Create
`~/.config/opencode/model-policy.json` (or
`${XDG_CONFIG_HOME}/opencode/model-policy.json` for an absolute XDG_CONFIG_HOME):

```json
{
  "contextCap": 350000,
  "providerIDs": ["opencode-go", "opencode"],
  "modules": { "allowlist": true, "aliases": true }
}
```

Every override is optional. Set `OPENCODE_MODEL_POLICY_CONFIG` to an **absolute**
JSON file path in the OpenCode service environment to override the default
location. A missing optional default file uses shipped defaults; a missing
explicit file, invalid JSON, unknown field or invalid value emits a diagnosis
and denies every catalog model with no aliases (no silent fallback to
a larger cap or weaker access policy). No project-directory lookup, remote config, or writes. After a
change, restart the service. `contextCap` is a positive safe integer in
tokens. Default 350000: IDs get `-350k` and labels ` (350k)`; exact
non-multiples of 1000 use the token count (e.g. `350001` → `-350001`).
Suffixes cannot be set independently. `providerIDs` is a list of unique
nonempty provider IDs; it scopes automatic variants, label normalization and
the shared-cap Go family rules. An empty list turns those off. The fixed
OpenAI family aliases do not use this adjustable cap. The table assumes
`modules.access` is false (default).

| modules.allowlist | modules.aliases | Result |
|---|---|---|
| true | true | Default: both modules, current curated OpenAI 272k aliases, shared Go cap and latest-only family visibility |
| true | false | Visibility and downward-only limits only, no generated aliases or fetch |
| false | true | Family and capped aliases/labels only; no provider exclusions, no hiding older native family versions |
| false | false | No hooks, fetches or transforms |

**Allowlist-only note:** The default OpenAI whitelist admits only generated
`*-272k` aliases, so no OpenAI catalog models are selectable when generation
is off. It does not silently substitute uncapped native IDs. Either re-enable
aliases or explicitly replace the policy with permitted native IDs, e.g.:

```json
{
  "modules": { "allowlist": true, "aliases": false },
  "policies": {
    "openai": {
      "enabled": ["gpt-6-luna"],
      "disabled": [],
      "limits": { "gpt-6-luna": { "context": 272000, "input": 272000 } }
    }
  }
}
```

The optional external `policies` object replaces the full bundled policy map
(not merged). Take care when replacing it: omitted providers are unrestricted.
For existing non-plugin aliases the visibility policy remains keyed by their
own ID; explicit source denies additionally block generating new aliases to
that source. Its per-provider `enabled` (nonempty whitelist, empty blacklist), `disabled`
(disabled always wins) and `limits` (positive integer downward ceilings on
context/input) are validated. `familyAliases` patterns remain versioned in the
plugin's config.json. The default OpenAI four rules are unchanged.

## Optional model access rules (Allow / Deny, no Ask)

In the same external JSON, turn on `modules.access` and add ordered rules:

```json
{
  "modules": { "access": true },
  "accessRules": [
    { "effect": "deny", "pattern": "*contributor*" },
    { "effect": "allow", "pattern": "*contributor*", "projectID": "your-exact-project-id" }
  ]
}
```

The example denies Contributor models globally, except in one centrally
authorized project. Find the exact OpenCode project ID in the server's
`GET /api/location` project metadata; do not use a directory nickname.
Rules are evaluated in array order; the last match wins, default allow.
Use a first rule `{"effect":"deny","pattern":"*"}` for a deny-by-default
policy. Glob `*` matches zero or more characters, `?` one character;
other punctuation is literal. Matching is case-insensitive, against the
whole candidate's ID, native modelID, original/current display name and
each prefixed with its provider ID plus slash (e.g. `opencode-go/*`).
Project IDs are exact, case-sensitive. Rules with projectID apply only
to that project. No project configuration can override the central file.

For aliases, each linked native target must also be allowed; allowing only
an alias ID cannot bypass a native deny. Missing or cyclic targets are
denied. Rules never re-enable a model hidden by the existing allowlist or
family policy. The final model transform disables denied rows (using
`enabled=false`, since removal can be followed by OpenCode overlays).
The picker reflects that result unless a later overlay re-enables it.

For OpenCode V2 session requests, the experimental model-resolution hook
checks the selected model, the model-request hook checks the resolved
model (including a later router's selection), and the native HTTP hook
returns a synthetic 403 if denied. The runtime verifies the actual
session project/location and model registry; inability to verify the
session, a location mismatch, or unknown model is denied. No real model
is substituted. In v2.7.0 the first two hooks' thrown errors abort the
session call; this rejection contract is experimental and may change.
The HTTP response veto is a defense for session HTTP, not WebSocket
traffic; the earlier model-request hook must succeed to cover a WS call.
All four session request kinds (primary, title, compaction, generate)
use the same check. No security boundary is claimed: other privileged
plugins, late raw HTTP/body/frame rewrites, non-session experimental
generation, direct provider calls, and OpenCode-version changes are not
covered authoritatively by this plugin. Use a core model authorization
policy when available. This is local cost/selection governance, not
multi-user sandboxing. Keep access off until the exact installed OpenCode
version and plugin order have been verified with a local fake provider.

## Deterministic order (not user-reorderable)

1. Read validated config and resolve stable family targets against the
   original registered provider catalog. The OpenAI native targets must be
   seen before whitelist visibility is applied; enabled aliases can forward
   to those native models without making them selectable.
2. Apply allowlist **eligibility** to proposed alias IDs and explicit source
   denies before generating anything. The alias module alone materializes
   family aliases, then the policy's latest-only visibility stage hides old
   family sources only when allowlist is enabled and a valid target exists.
3. Generate additional direct capped aliases for still-enabled eligible
   sources, normalize originals' labels, skip exact same-cap coverage by
   an enabled, policy-permitted family alias. In OpenCode's final model-transform stage the
   allowlist enforces visibility and ceilings on all rows, including aliases.
   It never creates an alias. When aliases is disabled, that final
   model transform is the only hook.

No arbitrary reordering (which could hide all valid sources before selecting,
or duplicate family aliases). No poll, periodic wake, reload or session
switch. The one bounded quota fetch happens only with alias generation
enabled; failed quota lookup keeps last evidence.

## Fixed and shared family aliases

| Family | Default alias and label | Limit |
|---|---|---|
| openai/gpt-luna | luna-272k / Luna (272k) | context + input 272000 |
| openai/gpt-terra | terra-272k / Terra (272k) | context + input 272000 |
| openai/gpt-sol | sol-272k / Sol (272k) | context + input 272000 |
| openai/gpt-astra | astra-272k / Astra (272k) | context + input 272000 |
| opencode-go/deepseek-flash | deepseek-flash-350k / DeepSeek Flash (350k) | shared context |
| opencode-go/hy-flash | hy-flash-350k / Hy Flash (350k) | shared context |
| opencode-go/muse-ember | muse-ember-350k / Muse Ember (350k) | shared context |

Go rules have unsuffixed stems and `sharedContextCap: true`, so changing
the external cap derives all their IDs/names and context from the same
source. A family alias with a smaller native window retains the stable
ceiling ID, but displays its actual lower limit. A more restrictive final
per-ID policy cap also updates the label of an alias generated by the plugin. Invalid/missing native
context is skipped. Never raise or invent limits; missing input metadata
stays missing, and all other limits/costs/variants stay inherited.
The four fixed OpenAI ceilings stay 272000 regardless of the shared cap.

Candidates come only from the same registered provider/family catalog:
real enabled chat source (`id === modelID`), anchored version pattern's
named numeric `version` group, highest stable tuple, not release dates.
Healthcare siblings excluded by OpenAI patterns. Prerelease/deprecated
cannot displace a stable version. Missing/ambiguous targets keep last valid
target and log, and do not hide candidates. Verified unlimited Free routes
may win a same-version tie; unknown/limited Free are ineligible. Evidence is
the bounded `familyAliases.quotaUrl` fetch; distinct worker rules URL
never substitutes for failed free-quota evidence. When the allowlist module
is on and a valid latest target is newly resolved/materialized, hide older
stable, prerelease and deprecated concrete sources; same-version routes
stay as they are unless the configured provider whitelist restricts them.

## Direct per-model aliases

For each enabled catalog original of configured providers with valid native
`limit.context > contextCap`, generate one alias with the exact forwarding
ID, copied metadata and lower context only. Free models included. Skip
generated IDs already occupied in that provider and coverage by an enabled
same-suffix alias with the same effective context after per-ID policy
ceilings forwarding to that target. Coverage is per
provider and target ID; a differently capped, policy-disallowed or disabled alias doesn't
suppress a valid new alias. Aliases themselves are never recapped. Replay
is idempotent on a stable catalog.

Names strip version/release noise and normalize Hy Flash capitalization;
one-letter identity names (o3) and Free/Contributor markers survive.
Contributor is restored from the ID when missing from the catalog name.
Enabled originals of configured providers get their actual formatted
context window (e.g. Hy Flash (1M)); IDs, limits and metadata stay unchanged.
Existing aliases' labels are untouched. Full-window originals remain
available unless policy visibility excludes them.

All generated aliases are plugin-owned: never declare them in the late
`providers.*.models` overlay in global `opencode.jsonc`; that would pin
their `modelID`. Root `model` and each `agents.<role>.model` may reference
the generated aliases by ID. They are never automatically rewritten.

## Migration from the two old plugins

Before restarting after a pull, replace **both**
`model-allowlist` and `model-300k` paths with `model-policy` in the
global plugins array. Remove any older auto-discovered directory/direct
.ts copies or entries; never load the old IDs alongside this plugin.
Preserve unrelated registration, providers and role assignments.
The new directory is independent of the chosen cap. To retain old
`-300k` references, set `{"contextCap": 300000}` in the external file.

To adopt the default 350k, back up global JSONC and explicitly update affected
model reference strings, e.g. `opencode-go/hy-flash-300k` →
`opencode-go/hy-flash-350k`; apply the same procedure after a future cap
change. Do not edit unrelated models, variants or OpenAI 272k aliases.
Check old plugin-owned alias definitions in the late overlay and remove
only those obsolete definitions. Existing sessions are not switched.
Restart and verify the actual picker and model references before use.

## Verify

```sh
node --test tests/model-policy/*.test.mjs
opencode service restart
opencode plugin list
opencode api get /api/model | jq -r '
  .data[] | select(.enabled == true) |
  [.providerID, .id, .name, .modelID, (.limit.context|tostring), (.limit.input|tostring)] | @tsv'
```

With shipped defaults, the four OpenAI aliases have context/input 272000;
the three latest Go family aliases and automatic eligible direct aliases
have a 350000 ceiling. No duplicate direct Hy alias when the same-cap family
alias covers it. Fresh picker labels reflect actual native windows. The
offline tests execute the plugin setup hooks with synthetic catalog editors,
including module toggles and external config; live service verification is a
separate installation check.
