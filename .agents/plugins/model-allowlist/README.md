# model-allowlist — installation and operation

A local OpenCode V2 plugin implementing **one independent allowlist policy per
provider**. A provider with no policy is completely untouched: no
`enabled = false`, no cap. `config.json` here is the source of truth for the
**plugin decision** (which providers have a policy, their model keys and caps);
the global `opencode.jsonc` defines the selectable alias entries and must agree
with it. On this machine only `openai` has a policy: the two stable 272k
aliases stay selectable, every other **OpenAI** model — including future ones —
is disabled. `opencode-go` is intentionally not configured here: its uncapped
originals and its 300k aliases remain visible exactly as the global config and
catalog provide them (that provider can be restricted in the web interface).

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
   ├── index.ts        ← loads config.json and runs the transform
   ├── policy.mjs      ← pure per-provider policy, unit-tested with a fake editor
   ├── config.json     ← policies / enabled / disabled / limits (edit this)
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

3. Restart the service — a plain `reload` can report a stale catalog:

   ```sh
   opencode service restart
   ```

4. Verify:

   ```sh
   opencode plugin list          # model-allowlist / local
   opencode api get /api/model | jq -r '
     .data[] | select(.enabled == true) |
     [.providerID, .id, (.limit.context|tostring)] | @tsv'
   ```

   Expected: under `openai`, exactly `luna-latest-272 272000` and
   `terra-latest-272 272000`; under `opencode-go`, the uncapped originals
   (`hy4-flash`, `deepseek-v4.1-flash`) and the two 300k aliases
   (`hy4-flash-300k`, `deepseek-v4.1-flash-300k`) are unchanged.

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

To add a model, add its ID to that provider's `enabled` (and a `limits` entry
if it needs a cap); to disable one, add its ID to that provider's `disabled`.
Restart after any change: `opencode service restart`.

## Operation

- **Forwarding target** — alias IDs are stable. To move `luna-latest-272` to a
  newer model, change only `modelID` in `opencode.jsonc`; it must be a real
  model ID registered with OpenAI. Caps, plugin, prompt and role assignments
  stay.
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

The policy is pure and unit-tested with Node's built-in test runner and a fake
editor; the `Plugin tests` GitHub workflow runs it on pushes and PRs. The
budget workflow only validates file/line counts, not plugin behaviour.

```sh
node --test tests/model-allowlist/*.test.mjs
```
