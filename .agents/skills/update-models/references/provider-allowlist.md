# Provider allowlist — OpenAI: stable Luna/Terra aliases at 272k

Standing user decision (2026-12-07), to re-apply on **every device at initial
setup** (see `agent-config` §5). Scope: the **OpenAI model picker only**. The
root `model` and every `agents.<role>.model` stay on
`opencode-go/hy4-flash-300k`; `namespaceRule: opencode-go-only` in
`model-preferences.md` is unchanged.

## Rule

- Two **stable** aliases: `luna-latest-272` and `terra-latest-272`. Their IDs
  never change; `modelID` is the real model registered with OpenAI — currently
  `gpt-6-luna` and `gpt-6.1-terra`. Upgrading means changing `modelID` (the
  forwarding target) and nothing else.
- Cap: `limit.context: 272000` and `limit.input: 272000` on both aliases.
  Terra's catalog input is 500000 and must be lowered when the context shrinks;
  Luna's catalog input is already 272000. `limit.output: 128000` is inherited.
  Alias, not variant, not plugin, downward only — see `references/context-caps.md`.
- Fail-closed filter: the local plugin disables every OpenAI model that is not
  on the allowlist, including models published later. No `disabled: true`
  denylist in `opencode.jsonc` is needed or maintained. The versioned plugin
  (plus its installation README): `.agents/plugins/openai-allowlist/`.
- White/blacklist are both one-line edits in the plugin (see the sections below).
  Re-verify after every OpenCode upgrade and when the catalog changes — a
  plugin API change can silently break a transform.

## Why a plugin, not V1 `whitelist` or config-only (verified 2026-12-07, v2.4.5)

The V1-style `provider.<id>.whitelist` / `enabled_providers` snippet that still
circulates is **not** effective in V2: with a whitelist in the global config,
`/api/model` still listed every OpenAI model.

- The V2 normalizer drops `whitelist`/`blacklist` as "accepted but unsupported":
  [issue #49986](https://github.com/anomalyco/opencode/issues/49986) (open) and
  the [migration guide](https://opencode.ai/v2/docs/migrate-v1#accepted-but-unsupported-fields).
  Issue #61110 ("no effect on the model picker") was closed as its duplicate.
- `models["*"]: { "disabled": true }` was proposed in PR #54372 but closed
  unmerged; wildcard overrides are still a draft PR (#63710). Local test on
  2.4.5: `"*"` disabled nothing — it displaced the config aliases instead.
- Native allowlist requests remain open: #64560 (per-provider `allow`), #61601
  (model-level policies); #44070 (`model.use`) was closed as not planned.
  `enabled_providers`/`disabled_providers` are deprecated; V2 uses `policies`.
- Config-only `disabled: true` per model is a denylist: new models arrive
  enabled. `editor.remove()` is a silent no-op for config-listed models
  (issue #63100) — use `enabled = false`, never `remove()`.

## Installation and day-to-day changes

The full step-by-step guide, config snippet and troubleshooting live in
`.agents/plugins/openai-allowlist/README.md`. In short:

1. Add the repo plugin directory to the global `plugins` array (absolute path,
   adjusted per device), so updates arrive with `git pull`:

   ```jsonc
   "plugins": [
     "/Users/<user>/dev/agents-skills/.agents/plugins/openai-allowlist"
   ]
   ```

   Remove any older machine copy under `~/.config/opencode/plugins/` so the ID
   is not registered twice. Configured local paths must be directories.
2. Put only the two 272k aliases in `providers.openai.models` (see README).
3. `opencode service restart` — a plain `reload` can report a stale catalog.

**Forwarding** = change only `modelID` in the config to a newer real OpenAI
model ID; alias names, cap, plugin and role assignments stay. **Whitelist** =
`ALLOWED` in `index.ts` holds the alias IDs. **Blacklist** = `ALLOWED` empty
(`new Set([])`) plus IDs in `DENIED`; `DENIED` wins in both modes.

## Verify

```sh
opencode plugin list          # openai-allowlist / local must appear
opencode api get /api/model | jq -r '
  .data[] | select(.providerID=="openai") |
  [.id, (.enabled|tostring), (.modelID), (.limit.context|tostring)] | @tsv'
```

Expected: exactly two rows — `luna-latest-272 true gpt-6-luna 272000` and
`terra-latest-272 true gpt-6.1-terra 272000` — despite **no** `disabled` entries
in the config. That is the fail-closed proof. The policy is also unit-tested
(`node --test tests/openai-allowlist/*.test.mjs`, CI: `Plugin tests` workflow);
re-run it after changing `ALLOWED`, `DENIED` or the transform.

## Paste-ready prompt for a fresh device

> Apply the standing OpenAI model rule during initial setup. Add the stable
> aliases `luna-latest-272` (`modelID: gpt-6-luna`) and `terra-latest-272`
> (`modelID: gpt-6.1-terra`) under `providers.openai.models` in the global
> `opencode.jsonc`, each with `limit.context` and `limit.input` = 272000, and no
> other model entries. Keep `settings.reasoningEffort: xhigh` on Luna — a model
> setting, not a variant (the standing `variants: none` rule still holds).
> Point the global `plugins` array at the repo directory
> `<agents-skills>/.agents/plugins/openai-allowlist` (absolute path, no copy or
> symlink), remove any older machine copy, and read its README for install and
> operation. Its `ALLOWED` set holds
> the two alias IDs (whitelist; empty = blacklist mode, DENIED hides
> individual IDs), and it disables every OpenAI model not allowed, including
> future ones.
> Do not touch any role assignment — root, plan, build, general and explore
> stay on `opencode-go/hy4-flash-300k`. Record the rule in
> `model-preferences.md` (`openaiProvider`), restart the service, and confirm
> `opencode plugin list` shows `openai-allowlist` and `/api/model` lists exactly
> those two aliases.
