# New machine — model aliases and allowlist plugin detail (§5)

> Load when: wiring, on a new machine or after a change, the reduced-window
> model aliases, the standing OpenAI picker allowlist / `model-allowlist`
> plugin, or the seven family aliases. Core bring-up stays in `../SKILL.md` §5.

- Give the models the config actually selects a reduced-window alias — main
  agents (`plan`, `build`) the larger cap, subagents the smaller one — per
  `update-models`, `references/context-caps.md` (load it by exact ID).
- Apply the standing OpenAI picker allowlist on **every** device too — the
  four stable OpenAI aliases forward to the real OpenAI models; a local
  `model-allowlist` plugin at `.agents/plugins/model-allowlist/` (with its
  README), loaded from the repo via the global `plugins` array so updates
  arrive with `git pull`, applies one policy per provider from `config.json`
  (only `openai` configured: other/future OpenAI models disabled, aliases
  capped at 272k; providers without a policy — e.g. `opencode-go`, whose
  catalog originals stay uncapped while its plugin-owned `*-300k` family aliases
  carry the 300k context cap from `familyAliases` — are untouched by a
  policy; not a denylist: V2 has no native allowlist); the rule is in
  `model-preferences.md` (`openaiProvider`), with snippet, verification and a
  paste-ready prompt in `update-models/references/provider-allowlist.md` (load
  `update-models` by exact ID).
- The same plugin also owns six active stable family aliases:
  `luna-272k` / `terra-272k` / `sol-272k` /
  `astra-272k` (OpenAI, 272000 context and input) and
  `deepseek-flash-300k` / `muse-ember-300k`
  (OpenCode Go, 300000 context only, `input` inherited); they follow the top
  stable version of their family in the same provider's catalog. The seventh
  rule `opencode-go/hy-flash` (`hy-flash-300k`) ships `disabled: true`, so the
  visible Hy4 cap is the single static `hy4-flash-300k` alias, not a second
  row. The six active aliases must be plugin-owned — no fixed
  `providers.*.models` entries in global config, or its late overlay pins
  their `modelID`. Root `model` and every `agents.<role>.model` stay unchanged.
- Load `.agents/plugins/model-300k/` by absolute path in the same `plugins`
  array: it creates one `-300k` alias per enabled `opencode-go` model above
  300000 context (free included), with version-free labels; see that README.
- Load `.agents/plugins/model-fallback/` by absolute path in the same `plugins`
  array, without copying. Quota/budget errors retry the next chain entry.
  Routable same-provider hops are transparent; cross-provider or unroutable
  hops switch the session model before retrying. Chains use existing aliases
  or catalog models, never own models or change root/agent assignments.
- The hidden `repo-plugins` skill (load by exact ID) covers repo-loaded plugin
  installation, time-aware `worker` / `worker-300k` aliases and fallback chains.
- Bootstrap work then loads `project-setup` and `permissions` **by exact ID**
  (both are hidden, §7).
