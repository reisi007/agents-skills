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
  denylist in `opencode.jsonc` is needed or maintained. Template:
  `templates/openai-allowlist-plugin.ts`.
- White/blacklist are both one-line edits in the plugin (see Anleitung below).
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

## Anleitung — installation and day-to-day changes

1. Copy `templates/openai-allowlist-plugin.ts` to
   `~/.config/opencode/plugins/openai-allowlist.ts`. Direct `.ts` files there are
   auto-discovered; no `plugins` entry in config is needed.
2. Add only the two aliases to `~/.config/opencode/opencode.jsonc`:

```jsonc
"openai": {
  "models": {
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
  }
}
```

3. `opencode service restart`. A plain `reload` can report a stale catalog; the
   restart is what proves the transform is active (it interrupts the session).

**Forwarding target** — to move `luna-latest-272` to a newer OpenAI model,
change only `modelID` in the config (`gpt-6-luna` → new registered ID). The
alias name, the cap, the plugin and all role assignments stay as they are.

**Whitelist** — keep `ALLOWED` in the plugin file set to the alias IDs; add an
alias there when introducing one, remove one to park it. Everything unlisted
(including future models) is disabled automatically.

**Blacklist** — set `ALLOWED` to an empty set (`new Set([])`) for allow-all
mode, then list the IDs to hide in `DENIED` (also works to park a single alias
while in whitelist mode). `DENIED` always wins over `ALLOWED`.

## Verify

```sh
opencode plugin list          # openai-allowlist / local must appear
opencode api get /api/model | jq -r '
  .data[] | select(.providerID=="openai") |
  [.id, (.enabled|tostring), (.modelID), (.limit.context|tostring)] | @tsv'
```

Expected: exactly two rows — `luna-latest-272 true gpt-6-luna 272000` and
`terra-latest-272 true gpt-6.1-terra 272000` — despite **no** `disabled` entries
in the config. That is the fail-closed proof.

## Paste-ready prompt for a fresh device

> Apply the standing OpenAI model rule during initial setup. Add the stable
> aliases `luna-latest-272` (`modelID: gpt-6-luna`) and `terra-latest-272`
> (`modelID: gpt-6.1-terra`) under `providers.openai.models` in the global
> `opencode.jsonc`, each with `limit.context` and `limit.input` = 272000, and no
> other model entries. Keep `settings.reasoningEffort: xhigh` on Luna — a model
> setting, not a variant (the standing `variants: none` rule still holds).
> Copy the `openai-allowlist` plugin template from skill
> `update-models` (`templates/openai-allowlist-plugin.ts`) to
> `~/.config/opencode/plugins/openai-allowlist.ts`: its ALLOWED set holds the
> two alias IDs (whitelist; empty = blacklist mode, DENIED hides individual
> IDs), and it disables every OpenAI model not allowed, including future ones.
> Do not touch any role assignment — root, plan, build, general and explore
> stay on `opencode-go/hy4-flash-300k`. Record the rule in
> `model-preferences.md` (`openaiProvider`), restart the service, and confirm
> `opencode plugin list` shows `openai-allowlist` and `/api/model` lists exactly
> those two aliases.
