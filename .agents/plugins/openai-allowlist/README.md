# openai-allowlist — installation and operation

A local OpenCode V2 plugin that keeps the OpenAI picker **fail-closed**: only
the explicitly allowed aliases stay selectable; every other model — including
models published later — is disabled. No `disabled: true` denylist in
`opencode.jsonc` is needed.

## Install (every device)

1. Point the global `plugins` array at this directory in the versioned repo —
   an absolute path, adjusted per device:

   ```jsonc
   // ~/.config/opencode/opencode.jsonc
   "plugins": [
     "/Users/<user>/dev/agents-skills/.agents/plugins/openai-allowlist"
   ]
   ```

   That loads the plugin **from the repo**, so `git pull` updates the code
   automatically (restart the service afterwards) — there is no machine copy
   to drift and no symlink. Configured local paths must be directories. If a
   copy under `~/.config/opencode/plugins/openai-allowlist/` or a direct
   `openai-allowlist.ts` exists from an earlier setup, delete it: OpenCode
   auto-discovers those too and would register the same ID twice.

   This directory is the versioned source:

   ```text
   <agents-skills>/.agents/plugins/openai-allowlist/
   ├── index.ts        ← the plugin (fail-closed transform)
   ├── policy.mjs      ← pure allow/deny logic, unit-tested
   └── README.md       ← this file
   ```

2. Put only the two stable aliases into the global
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
   opencode plugin list          # openai-allowlist / local
   opencode api get /api/model | jq -r '
     .data[] | select(.providerID=="openai") |
     [.id, (.enabled|tostring), (.modelID), (.limit.context|tostring)] | @tsv'
   ```

   Expected: exactly `luna-latest-272 true gpt-6-luna 272000` and
   `terra-latest-272 true gpt-6.1-terra 272000`.

## Operation

- **Forwarding target** — the alias IDs are stable. To move `luna-latest-272`
  to a newer model, change only `modelID` in `opencode.jsonc`; it must be a real
  model ID registered with OpenAI. Cap, plugin, prompt and role assignments stay.
- **Whitelist** — `ALLOWED` in `index.ts` holds the alias IDs. Everything not
  listed is disabled, including future models. Add an alias there when you add
  one to the config.
- **Blacklist** — set `ALLOWED` to `new Set([])` (allow-all) and list the IDs to
  hide in `DENIED`. `DENIED` also wins in whitelist mode, e.g. to park one alias.
- **Upgrade check** — re-run step 4 after every OpenCode upgrade or catalog
  change: a plugin API change can silently break a transform. `editor.remove()`
  is a silent no-op for config-listed models (issue #63100); this plugin uses
  `enabled = false`.

## Tests

The allow/deny policy is pure and unit-tested with Node's built-in test runner;
the dedicated `Plugin tests` GitHub workflow runs it on pushes and PRs. The
budget workflow only validates file/line counts, not plugin behaviour.

```sh
node --test tests/openai-allowlist/*.test.mjs
```

Roles are intentionally untouched: root, `plan`, `build`, `general` and
`explore` stay on `opencode-go/hy4-flash-300k`.
