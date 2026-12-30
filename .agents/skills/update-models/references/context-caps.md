# Context caps — reduced-window model aliases

Detail for the cap rule in `SKILL.md` § "Variants". A window far larger
than the work needs is not free capacity: compaction starts late, the transcript
drifts, and the prompt grows into room nothing needs. The cap is a **client-side
budget** — the provider keeps accepting its full window, OpenCode compacts
earlier and treats the smaller number as the limit.

The default 350,000 figure is the configurable **target context length** for capped aliases, not a
provider-enforced window; on OpenAI the target is 272,000 because beyond that
the cost doubles.

## Mechanism

Declare a manual alias: same catalog `modelID`, new key, only `limit.context`
lower. The shipped `-350k` aliases are plugin-owned and must not be declared
in global config.

Example — illustrative non-350k custom cap (substitute the catalog model and
cap you actually configure):

A manually declared alias (not plugin-owned) looks like:

```jsonc
"providers": {
  "opencode-go": {
    "models": {
      "hy4-flash-128k": {
        "modelID": "hy4-flash",
        "name": "Hy Flash (128k)",
        "limit": { "context": 128000 }
      }
    }
  }
}
```

With shipped settings the root/agent 350k alias is `opencode-go/hy-flash-350k`, capped
at **350,000**: it is the plugin-owned family alias (`Hy Flash (350k)`,
currently forwarding to Hy4) from `model-policy`, and the default Hy 350k
default. Global config
may reference `opencode-go/hy-flash-350k` as a `model` string, but must not
define it (or any plugin-owned alias) under `providers.*.models` — the late
config overlay would pin its `modelID`. `model-policy` creates the other
`-350k` aliases for enabled `opencode-go` and `opencode` models above 350000
context, such as `opencode/muse-ember-1.1-free-350k`; all shipped `-350k`
aliases are plugin-owned. Its target-ID dedupe skips a duplicate direct
`hy4-flash-350k` alias because the family alias `hy-flash-350k` already covers
`hy4-flash`. The other 350k family aliases (`deepseek-flash-350k`,
`muse-ember-350k`) stay selectable and auto-forward to the newest stable
family version. The selected latest concrete model stays selectable uncapped
in `/models`; strictly older, prerelease and deprecated versions in configured
families are hidden once the current latest stable target resolves
unambiguously.

Measured 2026-11-01 against `opencode api get /api/model`: the alias inherits
`capabilities`, `cost`, `variants`, `compatibility`, `family`, `package` and every
limit key it does not override (`output`) from the catalog model — verified on
two catalog models (1,000,000 context / 384,000 output and 1,048,576 context /
65,536 output). Nothing else has to be repeated.

A catalog model that also carries `limit.input` has a second cap: lower it in the
same object when it exceeds the new context.

## Why not a variant, why not a plugin

- **Not a variant:** variants are valid model settings, but they do not express a
  context-window cap. A variant carries only `settings`, `headers` and `body` —
  `limit` is not part of its shape.
- **Not a plugin:** a server plugin can emit aliases (`ctx.model.transform`) and
  can target selected model IDs. The catalog-wide variant was considered and
  rejected: 27 catalog models were ≥500k on 2026-11-01, so it would flood the
  picker. The config does the same thing declaratively, reloads on save, and
  keeps every alias a deliberate entry. A plugin earns its place when the rule is
  **global** — `model.limit.context = Math.min(…)` across the catalog — which
  gives up the full-window option entirely. The `model-policy` plugin is the
  narrow exception: it creates one capped alias per large model and leaves
  every full-window original selectable — it never clamps the catalog globally
  (see `.agents/plugins/model-policy/README.md`).

## When, and how many

- **Bring-up** of a machine (`agent-config` §5) and every **role assignment**:
  one alias per cap in use, for the models the config actually selects — not for
  the catalog.
- **Split:** main agents (`plan`, `build`) take the larger cap, subagents the
  smaller one; a subagent's task is narrow, its transcript should be too. A main
  agent that also serves as a subagent keeps `mode: all`. At equal caps the same
  split can use a different model per role; all roles currently share the same
  configured 350k alias.
- **Downward only.** An alias above the provider's window is a number the client
  budgets against and the provider rejects.
- Naming: `<model-id>-<cap>k`, `(…k)` in `name`. `hy-flash-350k` (used by root
  and all roles) is the plugin-owned family alias capped at 350000 — global
  config may reference `opencode-go/hy-flash-350k` but must not define it
  under `providers.*.models`; the other plugin-owned caps are the other
  `*-350k` family aliases, the per-model `-350k` aliases from `model-policy`
  (both `opencode-go` and `opencode`, e.g. `opencode/muse-ember-1.1-free-350k`);
  none are declared manually in global config. A ladder of
  every size is clutter.

## Alternative, and verify

`compaction.buffer` (`"50%"` compacts at half the window) needs no alias, but it
applies to every model and leaves `limit` untouched. Use the percentage for one
shape of model, the alias when the choice must hold per session or per agent.

Example — substitute the alias actually configured:

```sh
opencode reload
opencode api get /api/model \
  | jq -r '.data[] | select(.id|test("hy-flash-350k$")) | "\(.id) \(.limit.context)/\(.limit.output)"'
```

The cap is shared by the default Go family aliases and automatic per-model aliases.
Set it outside the plugin in `~/.config/opencode/model-policy.json` (or the
absolute `OPENCODE_MODEL_POLICY_CONFIG` file); see the `model-policy`
README for XDG support, validation and migration of existing cap-suffixed refs.
