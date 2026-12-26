# Standing working rules

Moved here from the global `~/.config/opencode/AGENTS.md` (2026-12-10) so the
global file stays near-empty. These apply to work in every repository.

- **No slash commands of your own for rarely used flows** (user rule
  2026-10-17): `/skills` is the place for those; new commands only on explicit
  request. Exceptions are the model update (`commands/update-models.md`), the
  security review (`commands/security-review.md`) and the project setup
  (`commands/setup.md`) — all created only on explicit request; the security
  review additionally stays loadable by skill ID.
- **GitHub Issues are the tracker** (user rule 2026-11-01): open work lives as
  an issue in the repository, not in `AGENTS.todo.md` or another local task
  list. Commits link their issue (`Closes #N` when finished, otherwise
  `Refs #N`); the completion history lives in git and the closed issues.
  Deliberately discarded work is closed in its issue with the rationale.
- **Heavyweight local services run on demand only** (user rule 2026-12-12):
  VMs and container runtimes (Tart, Lima/Rancher, Colima, Docker) are started
  only for the task that needs them — never auto-started, never left running
  in the background without an owner. Whoever starts one stops it when the
  task ends and verifies it is gone (`tart list`, `ps`) before finishing; a
  backgrounded start without a cleanup trap ends up orphaned under PID 1
  (measured 2026-12-12: an 8 GB Tart VM ran 23.7 h ownerless). A running VM
  costs roughly its configured RAM — check what is already running and its
  footprint (`top -o mem`) before starting another one alongside it.
- **Focused local verification only on host `code-dev`** (user rule
  2026-12-26, low RAM): locally run only focused checks for the touched
  packages/files (targeted test files/suites, single-package typecheck or
  lint, `git diff --check`); never full test suites, full gate runs, or
  recursive parallel test runs on this host. Full gates remain mandatory —
  CI (PR/release workflows) is the full-gate evidence. This overrides
  conflicting project-local `AGENTS.md` gate instructions on `code-dev`
  only; it is not a reduction of the quality bar elsewhere.
