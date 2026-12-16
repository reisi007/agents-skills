---
name: Agent Config
description: 'Global OpenCode setup: new machine or project, opencode.jsonc, skills registration, commands, MCP servers, ownership and post-pull drift.'
metadata:
  opencode/autoinvoke: false
---

# Agent Config

After pulling this repo, go to §8. **Snippets** below means `references/snippets.md`.
Load hidden skills by exact ID.

## 1. Global config files

Under `~/.config/opencode/`:

- `opencode.jsonc`: permissions, agents, MCP, plugins and skill sources.
- `AGENTS.md`: host facts, working-rules pointer and short duties (§2a).
- `commands/<name>.md`: filename = slash command; body = prompt template
  (`$ARGUMENTS` passes arguments; no `@path` expansion). The agent copies
  `.agents/commands/` contents here, never symlinks. `update-models`,
  `security-review` and `setup` (loads `project-setup`) are explicit requests.
  Add commands only on request; use `/skills` for rare flows (2026-10-17).

## 2. Skills repo registration

Register `~/dev/agents-skills/.agents/skills` in `skills` (Snippets §1).
Add portable `<id>/SKILL.md` with `name` and `description`; use a kebab-case
directory ID. Commit and push; no config change. Other agents can use the same tree.

Later IDs win: built-ins → compatibility (`.claude/skills`, `.agents/skills`,
including project ancestors) → global → project `.opencode/skills` → explicit
`skills` entries. The repo thus overrides leftover project copies.
Include the [upstream tear catalog](https://raw.githubusercontent.com/anomalyco/tear/dev/skills/)
per its README for `build-verify` Step 2. Updates reach all registered machines
without vendoring or a repo commit. Registration does **not** load the body.

## 2a. Always-on rules

No global `instructions` key here. Inline mandatory duties (e.g. one heavy
run at a time on a RAM-limited host) in global or project `AGENTS.md`.
Use one line per duty, not a transcript. Version the kernel in `.agents/rules/`
(one screen, no history/examples); put reasoning, tables and evidence in the
linked skill. Neither a standalone rule file nor a skill trigger guarantees delivery.

- Global exception: point to `.agents/rules/working-rules.md`; read it when
  its topics arise, as OpenCode won't follow the pointer. Inline advisor escalation
  too (Snippets §6). Since 2026-12-10, omit duplicate CodeGraph guidance
  (MCP supplies it) and the discontinued question rule.
- Projects name `.agents/rules/build-verify.md` as kernel and keep only local
  commands. The flow loads via `build-verify`, not a global inline copy.

## 3. MCP servers

Declare CodeGraph **once globally** (Snippets §3); don't duplicate it in
projects. Keep project-only servers local (e.g. `nx-mcp` in
`angular-material-extended/opencode.json`). Use `opencode mcp add <name> -- <command…>`
in the project, `--global` for shared servers, `--url` for remote.
For prompt cost, output limits, rejected wrappers or stale connections,
read `references/mcp-codegraph.md`.

## 4. CodeGraph per project

Tools require an index at or above the queried path; otherwise use Read/Grep.
For approved code-project setup, follow `project-setup` and
`references/mcp-codegraph.md` (init, gitignore, hook, verification).
CLI: `codegraph status | sync | index | explore | upgrade`.
Never index or install the hook in `agents-skills` (docs/helpers; removed 2026-10-08).

## 5. New machine / new project

- Machine: `npm i -g @colbymchenry/codegraph`, clone
  `git@github.com:reisi007/agents-skills.git` under `~/dev`, apply §§1–3
  including advisor and command copies (create directory first). Only skills
  may alternatively symlink `~/.config/opencode/skills` to the repo skill tree.
  For every device and alias change follow `references/new-machine-models.md`:
  reduced windows, OpenAI picker allowlist, plugin-owned aliases and quota fallback.
  Then load `project-setup` and `permissions`. Finish with §8's fresh-session check.
- Project: `/setup` or `project-setup` for AGENTS.md, GitHub Issues, canonical
  gates, skills marker, conditional icon and CodeGraph for code projects only.
  Keep portable skills central (§7).

## 6. Commit convention (agents-skills)

Follow `build-verify` including `Verify:`, `nach-verify`, push and CI watch
(Snippets §4). One Conventional Commit per change (`feat(skill): …`).
Use explicit paths for add and commit, never `git add -A`; inspect `git show --stat`.
In shared trees every committer owns this duty regardless of branch policy:
bare commits include others' staged work; leave none of yours staged (Rule 4).

Amend only your own unpushed HEAD (wording, typo, forgotten file). After push,
make a new commit: rewriting a SHA breaks other projects' `skills-marker`
cursors. Even the general `build-verify` exception (own fresh push, unchanged
remote HEAD, disclose replaced SHA; `references/amend.md`) doesn't apply here.
If force is ever unavoidable, only `--force-with-lease` protects unseen work;
private single-user ownership isn't protection.

## 7. Ownership and hidden skills

- Own portable skills and rules: only here, in `.agents/skills/` and `.agents/rules/`.
- Third-party packs (daisyui, find-skills, opentui, stripe-*) stay where installed.
  Project-specific skills (nx-*, blog-beitrag, testimonial) stay local. Don't
  symlink them into global `~/.agents/skills/` (last two removed 2026-10-17
  to avoid advertising them everywhere).
- `metadata.opencode/autoinvoke: false` hides an ID from the model's list,
  not from `/skills`, `@<id>` or the `skill` tool. No automatic `/<id>`
  commands; §1 templates are separate. To find an ID by task, read
  `references/hidden-skills.md`.

## 8. After pull: setup drift check

Diff what landed (Snippets §5; fresh clone: check all). Report drift and why
**before** applying it locally. The agent performs the sync, not the user.

| Changed source | Action |
|---|---|
| `.agents/rules/` | Check delivery (§2a). Inline new mandatory duties; update only changed duties, never expand shorthand for wording differences. Preserve pointer and build-flow exceptions. |
| New skill | Verify exact ID resolves in a fresh session; no new wiring. |
| `.agents/commands/` | Compare contents, copy new/changed templates, remove machine copies of deleted templates only. |
| `.agents/plugins/*` | Follow `repo-plugins`: absolute repo paths in global `plugins`, remove stale copies/direct `.ts` in global plugins dir, `opencode service restart`, check `opencode plugin list` for `model-allowlist`, `model-300k` and `model-fallback`, verify chains and `/api/model` (four OpenAI aliases 272000/272000, Go aliases enabled, assignments unchanged). Never redeclare plugin aliases. |
| This skill §§2–3 or related references | Check skill paths, global inline duties and MCP wiring. |
| Snippets §6 | Reapply `advisor` in global config; sync `working-rules.md` and inline duty. |
| README setup or `.githooks/` | Repeat affected steps (URL, install, hook path); don't recreate this repo's removed hooks. |

Otherwise no action. After setup changes, `touch ~/.config/opencode/opencode.jsonc`
to refresh cached configuration. Verify once in a fresh session (inline text
appears as `Instructions from: <path>`).
