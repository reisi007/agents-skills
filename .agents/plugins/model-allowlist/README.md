# model-allowlist — installation and operation

A local OpenCode V2 plugin implementing **one independent allowlist policy per
provider**, plus two time-aware `worker` aliases whose switch rule comes from
runtime model data. A provider with no policy is completely untouched by the
allowlist part: no `enabled = false`, no cap. `config.json` here is the source
of truth for the **plugin decision** (which providers have a policy, their
model keys and caps) and for the two alias **forwarding targets**; the global
`opencode.jsonc` defines the selectable alias entries and must agree with it —
except for the worker aliases, which this plugin owns. On this machine only
`openai` has a policy: the two stable 272k aliases stay selectable, every other
**OpenAI** model — including future ones — is disabled. `opencode-go` is
intentionally not configured here: its uncapped originals and its 300k aliases
remain visible exactly as the global config and catalog provide them (that
provider can be restricted in the web interface).

## Install (every device)

1. Point the global `plugins` array at this directory in the versioned repo —
   an absolute path, adjusted per device:

   ```jsonc
   // ~/.config/opencode/opencode.jsonc
   "plugins": [
     "/absolute/path/to/agents-skills/.agents/plugins/model-allowlist"
   ]
   ```

   That loads the plugin **from the repo**, so `git pull` updates code and
   config together (restart the service afterwards) — there is no machine copy
   to drift and no symlink. Configured local paths must be directories. If an
   older copy under `~/.config/opencode/plugins/model-allowlist/` or a direct
   `model-allowlist.ts` exists, delete it: OpenCode auto-discovers those too
   and would register the same ID twice.

   This directory is the versioned source (four files = the plugin gate):

   ```text
   <agents-skills>/.agents/plugins/model-allowlist/
   ├── index.ts        ← loads config.json, fetches the rule, runs transforms + timer
   ├── policy.mjs      ← pure allowlist, rule parsing and alias logic (fake-editor tested)
   ├── config.json     ← policies, forwarding targets, buffer, URL, cap (edit this)
   └── README.md       ← this file
   ```

2. Keep only the two stable OpenAI aliases in the global
   `~/.config/opencode/opencode.jsonc` under `providers.openai.models`:

   ```jsonc
   "luna-latest-272": {
     "modelID": "gpt-6-luna",
     "name": "Luna latest (272k)",
     "limit": { "context": 272000, "input": 272000 },
     "settings": { "reasoningEffort": "xhigh" }
   },
   "terra-latest-272": {
     "modelID": "gpt-6.1-terra",
     "name": "Terra latest (272k)",
     "limit": { "context": 272000, "input": 272000 }
   }
   ```

   Do **not** add `worker` or `worker-300k` here (or under any provider): they
   are plugin-owned. OpenCode re-applies config-declared aliases *after* model
   transforms, which would overwrite the plugin's changing `modelID`.

3. Restart the service — a plain `reload` can report a stale catalog:

   ```sh
   opencode service restart
   ```

4. Verify:

   ```sh
   node --test tests/model-allowlist/*.test.mjs
   opencode plugin list          # model-allowlist / local
   opencode api get /api/model | jq -r '
     .data[] | select(.enabled == true) |
     [.providerID, .id, (.limit.context|tostring)] | @tsv'
   opencode api get /api/model | jq -r '
     .data[] | select(.id == "worker" or .id == "worker-300k") |
     [.providerID, .id, .modelID, (.limit.context|tostring)] | @tsv'
   ```

   Expected: under `openai`, exactly `luna-latest-272 272000` and
   `terra-latest-272 272000`; under `opencode-go`, the uncapped originals and
   the two config-declared 300k aliases are unchanged. The two plugin-owned
   aliases show `opencode-go`, the **same** `modelID` at that instant, and
   `worker-300k` at `300000`. Which `modelID` is correct depends on the current
   runtime rule (see below) — with no applicable rule, both show the configured
   off-peak target and never switch.

## Configuration (`config.json`)

Policies are keyed by `providerID` under the top-level `policies` map; model
keys inside a policy are plain model IDs. The shipped file:

```json
{
  "policies": {
    "openai": {
      "enabled": ["luna-latest-272", "terra-latest-272"],
      "disabled": [],
      "limits": {
        "luna-latest-272": { "context": 272000, "input": 272000 },
        "terra-latest-272": { "context": 272000, "input": 272000 }
      }
    }
  }
}
```

- **No policy = untouched** — a provider absent from `policies` is never passed
  to `editor.update`. Only `openai` is configured; all `opencode-go` models
  (including future ones) stay as the global config/catalog provides them.
- **`enabled` non-empty = whitelist** for that provider: only its listed model
  IDs are active; every other model of that provider, including future ones,
  is disabled. This is the shipped OpenAI mode and the scope of the
  fail-closed statement.
- **`enabled` empty = blacklist** for that provider: all its other models stay
  active; only the IDs in `disabled` are hidden.
- **`disabled` always wins** in both modes, within its provider.
- **`limits`** are per provider and per model: `context` and `input` are
  downward-only `Math.min` ceilings; a model with no cap entry is untouched.
- **`worker`** is a separate top-level key (not a policy): it holds the two
  forwarding targets, the leading-buffer parameter, the cap, the poll interval,
  the runtime rules URL and an empty optional fallback slot.

To add a model, add its ID to that provider's `enabled` (and a `limits` entry
if it needs a cap); to disable one, add its ID to that provider's `disabled`.
Restart after any change: `opencode service restart`.

### The `worker` block

```json
"worker": {
  "timezone": "UTC",
  "minutesBefore": 15,
  "targets": {
    "offPeak": "opencode-go/deepseek-v4.1-flash",
    "peak": "opencode-go/hy4-flash"
  },
  "limit": { "context": 300000 },
  "pollMs": 60000,
  "rulesUrl": "https://ocgo-pricing.all-the.rest/data/latest.json",
  "schedule": {}
}
```

- `targets` are the two `provider/model` forwarding strings. The shipped pair
  is the uncapped flash model off-peak and the other flash model during peak;
  neither target is ever a `*-free` model and the guard refuses one in either
  slot even if the config is edited.
- `minutesBefore` (15) is a **policy parameter**, the leading buffer before a
  rule window starts. It is not a switch time; the times come from runtime data
  (or from the optional fallback below).
- `limit.context` is the client-side cap for `worker-300k` only. It does not
  create a separate catalog model and does not affect `worker`.
- `pollMs` is the refresh interval (default 60,000 ms).
- `rulesUrl` is the runtime tracker document fetched at setup and on each
  timer tick, bounded by a 5-second abort timeout.
- `schedule` is the optional explicit fallback. It ships **empty**: there is no
  default rule and no hardcoded switch time in code or config.
- `ruleKey` is optional and absent in the shipped file. When present, its value
  names a `peakRules` entry directly instead of deriving the key from the
  off-peak target.

## Where the switch rule comes from

The primary source is the tracker at `rulesUrl`. Its top-level `peakRules` map
is keyed by a normalized model slug; each value carries a `peak` definition:

```json
{
  "peakRules": {
    "examplemodelflash": {
      "timezone": "UTC",
      "peak": { "days": [1, 2, 3, 4, 5], "windowsUtc": [[1, 4], [6, 10]] },
      "offPeak": { "days": [0, 6], "allDay": true }
    }
  }
}
```

`policy.mjs` parses this generically:

1. Normalize the configured **off-peak target** (or the `ruleKey` override):
   drop the `provider/` prefix, lowercase, remove punctuation except dots —
   e.g. `opencode-go/deepseek-v4.1-flash` → `deepseekv4.1flash`.
2. Look up that key in `peakRules`. No key match means **no rule**.
3. Only UTC rules with at least one valid day and window are accepted; other
   timezones or malformed entries are ignored (no switch, fail-closed).
4. Convert inclusive hour pairs to minute ranges: `[1,4]` covers 01:00 through
   **04:59**, ending at 05:00. `minutesBefore` is subtracted from the window
   start (15 → 00:45), so the plugin switches early and stays on the peak-safe
   target until the window ends. Day numbers are `getUTCDay()` values (0 = Sun).

There are no DeepSeek-specific keys, times or names in the plugin code; the
shipped target pair above is just configuration data. Changing a target to any
other catalog model changes which rule is selected, without touching code.

### Fallback and "no rule"

`worker.schedule` is used **only** when the runtime data has no applicable rule
or the fetch fails:

```json
"worker": {
  "schedule": {
    "timezone": "UTC",
    "days": [1, 2, 3, 4, 5],
    "windowsUtc": [[9, 17]],
    "minutesBefore": 15
  }
}
```

An omitted `minutesBefore` in the fallback uses the top-level
`worker.minutesBefore`. With no applicable runtime rule **and** no explicit
fallback, there is no switch: both aliases use the off-peak target at every
instant. The shipped config is exactly that case. A failed refresh keeps the
last known rule; if there was none, it consults the fallback (if any). A
successful fetch with no applicable rule clears the runtime rule, so a rule
being withdrawn from the tracker also means "no switch".

## Alias behaviour

Two stable aliases let the user pick a worker model without watching peak
times: `worker` (full context of the current target) and `worker-300k` (same
model, 300,000 client-side context cap). **Both forward to the same underlying
model at any instant.** Neither is ever a `*-free` model. Neither changes the
root or any `agents.<role>.model` assignment — those stay on
`opencode-go/hy4-flash-300k`. No session model switching is performed; only the
alias forwarding target changes.

The aliases are created under their target's provider in a replayable
`ctx.provider.transform` via `editor.models.update`, which copies the target's
catalog definition (capabilities/cost), sets `modelID` and, for the capped alias
only, lowers `limit.context`. The transform reads a mutable target snapshot.
A timer (cleared in setup cleanup) re-fetches the tracker and calls
`ctx.provider.reload()` / `ctx.model.reload()` **only** when the computed
target actually changes. Because the aliases are plugin-owned, they must
**not** be declared in global `opencode.jsonc`: that config overlay is applied
after plugin transforms and would reset their `modelID` to a fixed value.

### Usage examples

Ask for the alias in a prompt; the plugin picks the target from the rule:

- "Use `worker` for the long background analysis of this repo."
- "Run this audit with `worker-300k` so the transcript stays inside a 300k
  budget."
- "Which model are the worker aliases using right now?" — answer from the
  `jq` output above, not from global `opencode.jsonc`.

To change a target, replace one of the two `provider/model` strings under
`targets` with a real catalog model ID (never `*-free`). To set an explicit
schedule instead of relying on the tracker, fill `worker.schedule`. Then
`opencode service restart` and re-run both checks above — do not pin either
alias in `opencode.jsonc`.

## Operation

- **Forwarding target** — alias IDs are stable. To move `luna-latest-272` to a
  newer model, change only `modelID` in `opencode.jsonc`; it must be a real
  model ID registered with OpenAI. Caps, plugin, prompt and role assignments
  stay.
- **Worker forwarding** — `worker` / `worker-300k` are owned by this plugin and
  follow the runtime rule; edit `config.json`, not `opencode.jsonc`. The OpenAI
  aliases keep their config-owned forwarding.
- **Config-declared aliases** — `editor.remove()` is a no-op for models listed
  in global `opencode.jsonc` (issue #63100). For those aliases the config wins
  after transforms: to hide or re-cap one, change `config.json` and/or its
  entry in the global config rather than expecting this transform to do it.
  The transform is authoritative for catalog models not declared in config.
- **Upgrade check** — re-run step 4 after every OpenCode upgrade or catalog
  change: a plugin API change can silently break a transform.
- **Role assignments** — root, `plan`, `build`, `general` and `explore` stay on
  `opencode-go/hy4-flash-300k`; this plugin does not change them.

## Tests

The policy, rule parsing and alias logic are pure and unit-tested with Node's
built-in test runner and fake editors/JSON documents. The fetcher is injected
into `createWorkerRuntime`, so tests never touch the network. The `Plugin tests`
GitHub workflow runs them on pushes and PRs. The budget workflow only validates
file/line counts, not plugin behaviour.

```sh
node --test tests/model-allowlist/*.test.mjs
/home/dev/.local/bin/ratchet check --no-ratchet
```
