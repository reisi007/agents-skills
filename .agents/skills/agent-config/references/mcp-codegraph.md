# MCP / CodeGraph — detail (§3–§4)

> Load when: questioning the codegraph context cost, considering patching or
> wrapping `codegraph serve`, or doing the per-project CodeGraph runbook.
> Verbatim MCP block: `snippets.md` §3. Core wiring stays in `../SKILL.md` §3–§4.

- **Context cost of the server's own playbook (measured 2026-10-17):** codegraph
  ships its agent guidance inside the MCP `initialize` response
  (`instructions`, `dist/mcp/server-instructions.js`: 6,833 B for
  `SERVER_INSTRUCTIONS`, 1,173 B for the `NO_ROOT_INDEX` variant). Those are
  historical source sizes, not delivered bytes. Count only the selected variant
  after client rewriting, plus any notices and wrapping. At measurement time `codegraph serve --help`
  exposed only `--path/--mcp/--no-watch`, with no env override for instructions;
  the upstream request is
  `colbymchenry/codegraph#765` (comment 2026-10-17). Patching the versioned
  install (`~/.codegraph/versions/<v>/…`) would be lost silently on the next
  update, and a wrapper in front of `codegraph serve --mcp` was considered and
  **rejected** (user decision 2026-10-17).
- **Result size is separate.** In v1.6.7 `CODEGRAPH_EXPLORE_MAX_CHARS`
  sets an exploration budget, not a hard response or system-prompt limit.
  Below 18,000 characters `heldTo` can omit relationships, additional files
  and the budget note. Use `18000` to avoid forcing that tradeoff; smaller
  queries may still select the lean format automatically.
  Compare follow-up reads and correctness as well as payload before adopting
  a smaller budget. For known literals or paths, prefer targeted grep/read;
  reserve graph exploration for relationships and unfamiliar code.
- **Activation gotcha (full):** the running `opencode` service caches resolved
  configs. After changing the global `opencode.jsonc` or a project's
  `opencode.json`, trigger a reload with `touch
  ~/.config/opencode/opencode.jsonc` (the daemon watches the global dir) or
  use `/reload` — otherwise `opencode mcp list` may report the
  old state.
- **Per-project runbook (§4):** see the `project-setup` skill: `codegraph init`
  (index + gitignore), commit the gitignore, install the hook from that skill's
  `templates/pre-commit.sh`, `git config core.hooksPath .githooks`, then verify
  (`codegraph status`, `git hook run pre-commit` → `codegraph: index synced`).
  **Exception — `agents-skills` itself:** skills, docs and versioned helper
  scripts/templates (no application code), so no index and no hook there; the hook
  was removed 2026-10-08. Do not run this runbook against the skills repo.
