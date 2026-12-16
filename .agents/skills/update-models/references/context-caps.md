# Context caps — reduced-window model aliases

Detail for the cap rule in `SKILL.md` § "Variants". A window far larger
than the work needs is not free capacity: compaction starts late, the transcript
drifts, and the prompt grows into room nothing needs. The cap is a **client-side
budget** — the provider keeps accepting its full window, OpenCode compacts
earlier and treats the smaller number as the limit.

The 300,000 figure is the **target context length** for capped aliases, not a
provider-enforced window; on OpenAI the target is 272,000 because beyond that
the cost doubles.

## Mechanism

Declare an alias: same catalog `modelID`, new key, only `limit.context` lower.

Example — substitute the catalog models the config actually selects:

```jsonc
"providers": {
  "opencode-go": {
    "models": {
      "hy4-flash-300k": {
        "modelID": "hy4-flash",
        "name": "Hy4 Flash (300k)",
        "limit": { "context": 300000 }
      },
      "hy4-flash-128k": {
        "modelID": "hy4-flash",
        "name": "Hy4 Flash (128k)",
        "limit": { "context": 128000 }
      }
    }
  }
}
```

The configured root/agent alias is `hy4-flash-300k`, capped at **300,000**. It
is deliberately declared in the global config so root and agents keep a
resolvable model even if a plugin transform fails; `model-300k` creates the
other `-300k` aliases for enabled `opencode-go` models above 300000 context.
Do not redeclare those plugin-owned aliases (the config overlay would pin their
`modelID`). The `hy-flash-300k` family rule ships disabled so the visible Hy4
cap is the single static `hy4-flash-300k` alias, not a second row. The other
300k family aliases (`deepseek-flash-300k`, `muse-ember-300k`) stay selectable
and auto-forward to the newest stable family version. All catalog originals
stay selectable uncapped in `/models`.

Measured 2026-11-01 against `opencode api get /api/model`: the alias inherits
`capabilities`, `cost`, `variants`, `compatibility`, `family`, `package` and every
limit key it does not override (`output`) from the catalog model — verified on
two catalog models (1,000,000 context / 384,000 output and 1,048,576 context /
65,536 output). Nothing else has to be repeated.

A catalog model that also carries `limit.input` has a second cap: lower it in the
same object when it exceeds the new context.

## Time-aware worker alias

`worker-300k` is a **plugin-owned** alias (issue #59): the same cap rule as
above, but its forwarding `modelID` can change with the applicable peak/off-peak
rule. `worker` is the uncapped twin. Both forward to the same target at any time;
the windows come from runtime `peakRules` in the versioned model data, selected
generically by mapping the configured off-peak target's ID to its rule key. An
explicit `config.json` schedule is a fallback only; with neither runtime data nor
an explicit schedule there is no switch and both keep one stable target. The
leading buffer is a configurable policy parameter (shipped 15 minutes). Only
`worker-300k` sets `limit.context: 300000`; neither uses a separate 300k catalog
model or a `*-free` model. Targets and cap live in
`.agents/plugins/model-allowlist/config.json` under `worker`, with the optional
fallback schedule in `worker.schedule`; the aliases are
created by that plugin's provider transform and must not be redeclared in
global `opencode.jsonc`. This is alias forwarding, not a global model switch:
root and all `agents.<role>.model` stay on the configured 300k alias.

Cap and variant are different fields: these aliases also carry a configurable
reasoning-effort variant map (`low`/`medium`/`high`, default `medium`) written
into base `settings.reasoningEffort`; `limit.context` here is only the 300k
budget and a variant never expresses a cap. See the hidden `repo-plugins` skill.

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
  gives up the full-window option entirely. The `model-300k` plugin is the
  narrow exception: it creates one capped alias per large model and leaves
  every full-window original selectable — it never clamps the catalog globally
  (see `.agents/plugins/model-300k/README.md`).

## When, and how many

- **Bring-up** of a machine (`agent-config` §5) and every **role assignment**:
  one alias per cap in use, for the models the config actually selects — not for
  the catalog.
- **Split:** main agents (`plan`, `build`) take the larger cap, subagents the
  smaller one; a subagent's task is narrow, its transcript should be too. A main
  agent that also serves as a subagent keeps `mode: all`. At equal caps the same
  split can use a different model per role; all roles currently share the same
  configured 300k alias.
- **Downward only.** An alias above the provider's window is a number the client
  budgets against and the provider rejects.
- Naming: `<model-id>-<cap>k`, `(…k)` in `name`. `hy4-flash-300k` (used by root
  and all roles) is a static global-config alias; the plugin-owned caps are the
  `*-300k` family aliases and `worker-300k`. A ladder of every size is clutter.

## Alternative, and verify

`compaction.buffer` (`"50%"` compacts at half the window) needs no alias, but it
applies to every model and leaves `limit` untouched. Use the percentage for one
shape of model, the alias when the choice must hold per session or per agent.

Example — substitute the alias actually configured:

```sh
opencode reload
opencode api get /api/model \
  | jq -r '.data[] | select(.id|test("hy4-flash-300k$")) | "\(.id) \(.limit.context)/\(.limit.output)"'
```
