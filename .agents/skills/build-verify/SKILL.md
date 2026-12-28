---
name: Build Verify Flow
description: 'TRIGGER when a commissioned change in a git repo is about to be committed or pushed — from the START, not only on "verify": size threshold, commit message, review of the unpushed range, --amend vs. new commit, redo after CHANGES REQUIRED, TODO work, milestone review. NOT for research, questions, reading, or throwaway experiments. Flow: pull, implement, commit once, review the range, amend, push + CI.'
---

# Build Verify — pull, implement, commit, review, push

Follow Steps 0–6 **in order** from commission through green CI. Exclude research,
reading, questions and throwaway experiments. For gates read the project's
`AGENTS.md`; for the minimum and trivia criteria see
[`../../rules/build-verify.md`](../../rules/build-verify.md) (Rule 0 points here;
projects reference it, global config doesn't load it). For rationale, traps and
measurements see [`references/notes.md`](references/notes.md).
Check exceptional parallel-wave conditions below before creating any worktree.

## Step 0 — pull before any real change

`git status --porcelain` first (clean tree?); `git pull --rebase` only on a clean tree. **A dirty tree is never cleared automatically — ask before touching it.**

## Step 1 — commission, and the issue tracker

An issue, scratch priority note, or TODO line is **not** a commission. Orchestrator reads `AGENTS.md` + tracker, logs real decisions there (GitHub Issues by default), writes a temporary priority note only where repo policy permits (existing IDs/order only, never a second backlog, never staged, deleted when priorities settle).

## Step 2 — implement: size decides who

| Size (whole task, `git diff --shortstat`) | Who |
|---|---|
| ≤**5 files and ~80 diff lines** | orchestrator, inline |
| above (except the pure plugin-deletion carve-out in K1/K2) | **builder subagent** (target files + full specification) |

When in doubt, delegate. The threshold protects planning context on long tasks
and lets independent builders work in parallel.

**Small is not the same as trivial.** Only if all four `Kleinheits-Ausnahme`
criteria in the rule file hold may the orchestrator implement, commit and push
without review. Use `Verify: none (Kleinheits-Ausnahme, 0 rounds)`. Permissions,
plugins, `instructions` and hooks are never trivial — except pure deletion of a
self-contained plugin directory plus its global `plugins` entry (K2 in the rule
file). Reassess if scope grows.

Give each builder a fresh session and a complete brief, not another task's history.

**Tear verify** applies to stateful or concurrent code, parsers, codecs,
round-trips, protocols and flaky races. In the first builder pass require one
property or model plus a planted bug proving it can fail. Keep only state the
system just returned; don't build a shadow implementation.
Load the [upstream `tear` skill](https://github.com/anomalyco/tear/blob/dev/skills/tear/SKILL.md) (registered globally, `agent-config` §2). Quote the replay token on failure. Repeat seeds or increase runs where supported: in the hans hunt one seed passed and the next exposed a faulty oracle, not a product bug.
Quote the actual command from the repo's `AGENTS.md` (e.g. a test target);
`tear verify` is a label, not a presumed CLI. Trivia never triggers tear.

- **Heavyweight services on demand:** task needs Docker (Rancher Desktop/Lima) or Tart VM → load hidden `rancher-desktop` / `macos-vm-ui-testing` by exact ID, start only for this task, stop only what you started, verify stopped before finishing.

## Step 3 — commit once

```sh
git add <file1> <file2> …        # explicit paths, NEVER git add -A
git show --stat                  # current HEAD
git diff --cached --stat -- <file1> <file2>
git commit -F - -- <file1> <file2> <<'MSG'
feat(pricing): add peak-window calculation for z.ai plans

Verify: pending — review of the unpushed range scheduled
MSG
git show --stat
```

Headline: Conventional Commits (`feat|fix|docs|refactor|test|chore|perf` + optional scope). **One commit per task.** Any number claiming something about commit/gates names state + scope. Rewrite `Verify:` footer after verdict.
Tear triggered → footer gates include tear run — `tear verify: <repo-local command> green (<n> properties/models, seed <seed>)` — else explicit `tear: n/a (no trigger)`; unquoted tear claim = no evidence, like any gate.

In a shared tree a bare commit includes others' staged work. Every committer
must name paths and leave none of their own work staged. No branch policy
overrides this responsibility (Rule 4).

## Step 4 — review the unpushed range

A **different** subagent than author reviews once, before push. Object: `git diff origin/main...HEAD` + `git log --oneline origin/main..HEAD`. Briefing/contract/redo template: [`references/verifier-prompt.md`](references/verifier-prompt.md) — open at Step 4.
Check fit, completeness and minimality across rounds: a later commit can undo an earlier fix. Trust quoted mechanical gates (`ratchet check`, CI, triggered tear) except under the four verifier-prompt exceptions.

**Specialists in parallel when diff triggers them:** one fresh-session specialist per triggered area (security/architecture/performance/accessibility), same round/range/contract; UI → `ui-review` skill instead (capture + vision by main agent, no vision subagent). If the project declares a golden gate, UI review also loads hidden `visual-goldens` by exact ID.
One merged report: `critical`/`high` from any reviewer blocks `APPROVED`; fixes land in one shared Step-5 redo; only blocking-flagging specialists re-review.
Reviews dispatch together; gates stay sequential (Rule 8) — focused-only locally, full gates in CI (Rule 11). Read the trigger table in [`references/specialist-reviews.md`](references/specialist-reviews.md) first, then only the applicable checklists/templates.

Use fresh reviewers every round so they don't inherit the author's assumptions.
Only a builder fixing its own work on the same task may resume a session.
Use the session's **default model and its configured variant**, never a pinned
higher tier and never an explicit per-model override (Astra: Standard, not Max;
user rule 2026-12-20).

## Step 5 — redo after CHANGES REQUIRED

On `CHANGES REQUIRED`, read [`references/amend.md`](references/amend.md) (decision table and reflog recovery). Fix, amend (`git commit --amend --no-edit`), then re-review the **range**. Amend only your own unpushed task HEAD with no foreign work in the tree. After push expect a new commit and CI run; the conditional exception for your own fresh push requires `--force-with-lease` and repo permission.

Rewrite footer with verdict + numbers of reviewed state:

```
Verify: round 1 CHANGES REQUIRED (2 findings: 1 high, 1 medium)
Verify: round 2 APPROVED over origin/main...HEAD (f64 overflow at 1M peak fixed, missing test added); ratchet check green — 9 of 9 gates
```

## Step 6 — push, open PR, watch CI

`git push`; `gh pr create` (where repo requires PRs); `gh pr checks --watch`; `gh pr merge` (repo policy decides).
Except user explicitly requested manual verification — then don't push, but keep watching CI if any. Red CI takes **priority over all new work**.

**CI itself is the problem** (all hidden — load by exact ID): container-image pull fails (`unauthorized`), job dies exit 125 before any step → `ghcr-visibility`; E2E/test image (bake-in, base-image pin, browser version from lockfile) → `docker-test-image`; slow/flaky Playwright, `--workers=1`, sharding → `playwright-parallel`; path filters/docs-only triggering CI → `github-ci-filters`.

## Optional — milestone review (releases / every N features)

Not part of per-change loop; **loop stays mandatory — never replaces per-change review.**
Trigger: release or every N features (N per project, e.g. `AGENTS.md`). Scope: coherence across accumulated features, cross-feature E2E paths, regression scan. Dispatch fresh separate subagent + full brief (Step-2 pattern); findings = own fix tasks, each through full loop.

## Parallel waves — exceptional only, never default

Not a Step: exceptional shape across Steps 2–6. **Default always single-wave, one checkout** — large work too (Step 2 builder needs no worktree). Multiple worktrees only with one exceptional trigger **named in writing before first worktree**: measured unavoidable long CI (tens of minutes) no cheaper serial shape avoids, **or** user explicitly demanding very high parallelism in this commission.
Size/independence/"faster" never suffice — doubt → stay single-wave or ask.
Before the **first worktree**, read [`references/parallel-waves.md`](references/parallel-waves.md)
for independence, savings, ledger, conflict rules, briefs and CI fallback.
Use one tree per wave from a known-good SHA. Builders leave work uncommitted.
The orchestrator commits each wave, cherry-picks in dependency order, runs the
combined gate once, gets a fresh review of the whole range, pushes once and cleans up.
