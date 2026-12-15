---
name: Project Setup
description: 'TRIGGER when scaffolding a new project/repo, when starting work in a repository without a `.codegraph/` directory (code projects), without an `AGENTS.skills.md` marker, or without standard conventions/gates — bootstrap the standard project setup (AGENTS.md + GitHub Issues, canonical gates, skills marker, conditional project icon, CodeGraph for code projects).'
metadata:
  opencode/autoinvoke: false
---

# Project Setup — new-project bootstrap runbook

> **Size note:** over the ~150-line target — the overflow is the CodeGraph runbook detail, the icon rules, and the golden-gate decision lines.

Every project gets, at scaffold time:

1. A git repo
2. `AGENTS.md` + GitHub Issues as the open-work list
3. Canonical quality gates (skill `project-gates`)
4. `AGENTS.skills.md` marker
5. Conditional project icon (§2.6 — only if artwork exists/is intended)
6. For code projects only: CodeGraph index + pre-commit hook
7. Skill registration — this skill is registered globally (§2.7)

**Scope by project type.** Code project: all steps incl. CodeGraph + hook.
Docs/skills/scripts-only repo: skip CodeGraph + hook (indexing no symbols), the rest applies.
`agents-skills` itself is that case — no `.codegraph/`, no `.githooks/`, do not bootstrap it
there (reasoning in its `AGENTS.md`). The icon step is conditional/optional for all types (§2.6).

## 1. Why per-project setup is required

- CodeGraph is used via the **CLI** (`codegraph explore|status|sync`) and a **global MCP server**
  (single source: `agent-config` §3); the CLI needs the `codegraph` binary on `PATH` and a
  `.codegraph/` index — without one, `codegraph explore` reports "no index" and the agent falls back to grep/read.
- Conventions, gates and the skills marker likewise only exist per project: without them the
  first session guesses. ⇒ Do the setup during scaffolding, not "sometime later"; re-running `/setup` is safe (§4).

## 2. Runbook

### 2.1 Git repo

- Ensure a git repo exists (`git init` if needed); caught up git history helps
  the index's change detection but is not a prerequisite.

### 2.2 CodeGraph index — code projects only

1. From the repo root: `codegraph init`
   - Creates `.codegraph/` with `codegraph.db`, daemon files, logs **and** the tracked-able
     `.codegraph/.gitignore` (`*` + `!.gitignore`) that keeps all index artifacts out of git.
2. Commit the ignore file so every clone stays clean:
   `git add .codegraph/.gitignore && git commit -m "chore: codegraph index gitignore" -- .codegraph/.gitignore`
3. Verify: `codegraph status` (Files/Nodes populated) and
   `codegraph explore "main"` returns source.

### 2.3 Pre-commit hook (index freshness) — code projects only

1. `mkdir -p .githooks`. If `.githooks/pre-commit` does not exist yet, copy the
   canonical hook from this skill's `templates/pre-commit.sh`:
   `cp <skills-repo>/.agents/skills/project-setup/templates/pre-commit.sh .githooks/pre-commit`
   then `chmod +x .githooks/pre-commit`. If it already exists, keep its content
   as is — `project-gates` appends its ratchet block to the same file; never
   overwrite an existing hook.
2. `git config core.hooksPath .githooks` (local config — set once per clone).
3. Verify: `git hook run pre-commit` → prints `codegraph: index synced`, exit 0.
4. **Design: fails open.** Missing CLI or sync error ⇒ warning to stderr, exit 0. Index freshness
   is a convenience, not a commit gate (codegraph's own hook design: "never block git"). Repos
   without a `.codegraph/` index (e.g. docs-only) skip silently via `[ -d "$repo_root/.codegraph" ]`.
5. Do **not** use codegraph's built-in post-* installer (`installGitSyncHook` for `post-commit`/
   `post-merge`/`post-checkout`): it writes into `.git/hooks/`, which git **ignores** once
   `core.hooksPath` is set. If post-hooks are needed (e.g. WSL2 without watcher), version them in `.githooks/`.

### 2.4 Project conventions (AGENTS.md / open-work list)

- Create `AGENTS.md` — copy the structure of `portal.reisinger.pictures/AGENTS.md`
  (§1–§11) and adapt the module-specific sections. Keep the strict parts:

  - **Language:** code & docs EN, UI DE (mixed German terms in docs allowed).
  - **DoD — tests exist per stack:** backend → PHPUnit, frontend logic → Vitest,
    UI/components → Playwright E2E. Bug fixes need a regression test; refactorings may
    skip tests but must justify in the commit.
  - **Quality gates:** define the per-project stack gates in `AGENTS.md` (its lint/build/test
    commands) and roll out the canonical agent-rule gates via skill `project-gates` (ratchet
    preset `{ "preset": "agent-rules" }`, baseline, fast pre-commit tier, CI — run once per
    repo, idempotent). Reference `ratchet-gates` only for additional custom gates in codebases
    that already violate them — NOT the green-field default. No `any` / `@ts-ignore` /
    `eslint-disable`; safe patching (validate every search/replace); zero pre-existing
    failures; max 3 fix attempts, then hand back to the user. GUI projects
    decide the golden gate at scaffold time (deterministic harness present?
    Linux default platform, macOS only mac-specific/mac-trimmed harness),
    record the decision in `AGENTS.md`, and load hidden `visual-goldens`
    when adopted.
  - **Docs:** `features/` = permanent SOLL state (architecture, data models, API contracts);
    GitHub Issues = temporary tasks, review notes, session tracking. Every feature needs
    actionable issues incl. test-writing ones; commits reference them (`Closes #N` / `Refs #N`).
  - **E2E tagging:** every E2E test carries `{ tag: [...] }` — `@smoke` on the critical path,
    `@regression` before deploy, `@feature:<name>` for feature-specific selection.
  - **Build-agent rules (STRICT, orchestrator only):** build may read/edit only `AGENTS.md` and
    GitHub Issues (plus tiny typo/policy fixes in `AGENTS.md`). Every other file MUST be delegated
    — implementation to `general` (never `build`); independent tasks in parallel when sensible; a
    **separate** subagent verifies (verifier ≠ implementer); visual/screenshot checks by the main
    agent (vision-capable) — re-read ambiguous/high-stakes images yourself; do not guess.

- Open work lives in GitHub Issues, not in a repository file. If the project has
  no remote yet, create the issues once the remote exists and link them from the
  first commits.

### 2.5 Skills-Marker (AGENTS.skills.md)

- Create `AGENTS.skills.md` next to `AGENTS.md` by copying the template:
  `cp <skills-repo>/.agents/skills/skills-marker/templates/AGENTS.skills.md AGENTS.skills.md`
- Fill in the two header fields with the **current** SHA of the skills repo and today's date —
  `agents-skills-consumed: $(git -C <skills-repo> rev-parse --short HEAD)` plus `geprüft am: <YYYY-MM-DD>`.
  The skill table starts empty: a fresh project has nothing to apply yet, because nothing has been checked yet.
- **Why at scaffold time:** the marker records which state of the skills repo this project has
  checked. Without it, the first `git pull` in the skills repo produces a diff without a starting
  point, and "read the diff and guess what applies here" is exactly what the marker replaces.
  Format, range workflow and anti-patterns: skill `skills-marker` — not duplicated here.

### 2.6 Project icon — conditional

- OpenCode auto-discovers a project icon beside the project name (16px avatar): the server scans
  fixed candidate paths relative to the project root, first match wins (e.g. `assets/app-icon.svg`,
  `build/icon.*`, `src-tauri/icons/icon.*`, `favicon.*`/`icon.*`/`apple-touch-icon.png` in
  `public/`, `app/`, `src/app/`, `site/public/` or root, `logo.*` last).
- For a new project: FIRST check for an existing candidate (an existing web favicon counts — do
  not add a second icon next to it). If none exists AND artwork is provided/intended, place it at
  `assets/app-icon.svg` (the first fixed-path candidate, ahead of the web/logo names).
- Rules: square artwork (SVG preferred, own opaque background rect, bold motif legible at 16px;
  UI uses `object-fit: cover`, so non-square centre-crops); formats `.svg`/`.png`/`.ico`; file
  effectively <48KiB raw (≈49.1 kB; server stores a ≤64KiB base64 data URL in `project.icon_url`; v2.5.1
  does not downscale — oversized skipped; current main downscales rasters but SVG stays ≤64KiB,
  so the <48KiB bound works everywhere); file must lie inside the project root.
- Detection runs in the background on the next project resolve — not live-watched. A manual
  override via project settings takes precedence (a chosen colour suppresses the image).
- OPTIONAL polish, not a gate: no artwork → skip (letter/generated-tile
  fallback); never invent branding; do not add an icon to `agents-skills` itself.

### 2.7 Skill availability for new projects

- This skill `project-setup` (+ the `/setup` command) is loaded **by exact ID**. It is versioned
  in `agents-skills/.agents/skills/project-setup/` (GitHub: `reisi007/agents-skills`) and
  registered **globally** via the `skills` array in `~/.config/opencode/opencode.jsonc` (absolute
  path to `<agents-skills>/.agents/skills`), so it is registered and loadable by exact ID in
  every project (not advertised — hidden skill); `/setup` becomes active once its machine copy
  exists (`agent-config` §8). See the `agent-config` skill for the registration wiring.
- Fallback if the global entry is missing: clone `git@github.com:reisi007/agents-skills.git` and
  add its `.agents/skills` dir to the global `skills` array, or copy this folder into the new
  project's `.opencode/skills/` / `.agents/skills/` — project skills under `.agents/skills/` are
  auto-discovered (no config entry needed), ID = directory name.

## 3. Verification checklist

- [ ] (code projects) `codegraph status` shows Files/Nodes (not empty)
- [ ] (code projects) `git hook run pre-commit` prints `codegraph: index synced`;
      PATH without codegraph warns and still exits 0; after the gates step the
      hook still contains both the codegraph sync and the ratchet block
- [ ] (code projects) `git status` shows `.codegraph/.gitignore` as the only new
      file below `.codegraph/` (DB/logs/daemon files must NOT appear)
- [ ] (code projects) `core.hooksPath` = `.githooks` (`git config --get core.hooksPath`)
- [ ] `AGENTS.md` conventions present (language, DoD/tests, gates, docs, E2E tagging)
- [ ] Gates present: `ratchet check` runs, preset + baseline committed
- [ ] (GUI projects) golden-gate decision recorded in `AGENTS.md` (deterministic harness? platform + reason); when adopted, baselines committed and gate runs
- [ ] `AGENTS.skills.md` exists, its `agents-skills-consumed:` matches
      `git -C <skills-repo> rev-parse --short HEAD`, `geprüft am:` is today's date
- [ ] project icon: existing candidate kept, or assets/app-icon.svg <48KiB square added, or explicitly skipped (no artwork)
- [ ] Commit 1: `.codegraph/.gitignore` (code projects only); Commit 2: `.githooks/`
      (code only), `AGENTS.md`, `AGENTS.skills.md`, gates files, icon if added
      (open work stays in issues)

## 4. Maintenance

- CodeGraph CLI: `codegraph status | index | sync | explore | upgrade`.
- The `.codegraph/` index is maintained by the pre-commit hook and the
  codegraph daemon. No additional configuration files are needed.
- `AGENTS.skills.md` is advanced on every `git pull` in the skills repo: build the range from
  `agents-skills-consumed:`, check each touched skill against this project, record the result,
  then move the marker to the new SHA. Format/selection/anti-patterns: skill `skills-marker`.
- Re-running `/setup` is safe/idempotent per step (`project-gates` run-once idempotent; icon
  re-checked on project resolve); gates evolve via the `project-gates` / `ratchet-gates` skills.
