# New machine — model aliases and allowlist plugin detail (§5)

> Load when: wiring, on a new machine or after a change, the reduced-window
> model aliases, the standing OpenAI picker allowlist / `model-policy`
> plugin, or the seven family aliases. Core bring-up stays in `../SKILL.md` §5.

- Give the models the config actually selects a reduced-window alias — main
  agents (`plan`, `build`) the larger cap, subagents the smaller one — per
  `update-models`, `references/context-caps.md` (load it by exact ID).
- Apply the standing OpenAI picker allowlist on **every** device too — the
  four stable OpenAI aliases forward to the real OpenAI models; a local
  `model-policy` plugin at `.agents/plugins/model-policy/` (with its
  README), loaded from the repo via the global `plugins` array so updates
  arrive with `git pull`, applies one policy per provider from `config.json`
  (only `openai` configured: other/future OpenAI models disabled, aliases
  capped at 272k; providers without a policy — e.g. `opencode-go`, whose
  catalog originals stay uncapped while its plugin-owned `*-350k` family aliases
  carry the shared context cap (350k default) configured via the external model-policy settings — are untouched by a
  policy; not a denylist: V2 has no native allowlist); the rule is in
  `model-preferences.md` (`openaiProvider`), with snippet, verification and a
  paste-ready prompt in `update-models/references/provider-allowlist.md` (load
  `update-models` by exact ID).
- The same plugin also owns seven active stable family aliases:
  `luna-272k` / `terra-272k` / `sol-272k` /
  `astra-272k` (OpenAI, 272000 context and input) and
  `deepseek-flash-350k` / `hy-flash-350k` / `muse-ember-350k`
  (OpenCode Go, 350000 context only, `input` inherited); they follow the top
  stable version of their family in the same provider's catalog.
  `hy-flash-350k` (`Hy Flash (350k)`, currently forwarding to Hy4) is the
  plugin-owned 350k Hy default for root/agents. All seven aliases are
  plugin-owned:
  global config may reference plugin-owned alias IDs as `model` strings,
  but must not define them under `providers.*.models`, or its late overlay
  pins their `modelID`. Root `model` and every `agents.<role>.model`
  assignments stay unchanged by this plugin.
- The same plugin's alias module creates one `-350k` alias per enabled `opencode-go` and `opencode`
  model above the shared cap (350000 default, free included), with version-free labels,
  including per-model rows such as `opencode/muse-ember-1.1-free-350k` (and a
  static `hy4-flash-350k` when no family alias covers that target; the active
  `hy-flash-350k` family alias suppresses that duplicate). All `-350k` aliases are
  plugin-owned and never declared manually under `providers.*.models`; see that
  README.
- The hidden `repo-plugins` skill (load by exact ID) covers repo-loaded plugin
  installation and family/capped aliases.
- Bootstrap work then loads `project-setup` and `permissions` **by exact ID**
  (both are hidden, §7).

The shared cap can be changed outside the repo; use the `model-policy` README
for external JSON settings and migration of any old cap-suffixed model references.
