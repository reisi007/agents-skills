# Standing working rules

Moved here from the global `~/.config/opencode/AGENTS.md` (2026-12-10) so the
global file stays near-empty. These apply to work in every repository.

- **No slash commands of your own for rarely used flows** (user rule
  2026-10-17): `/skills` is the place for those; new commands only on explicit
  request. Exceptions are the model update (`commands/update-models.md`) and
  the security review (`commands/security-review.md`) — both created only on
  explicit request; the security review additionally stays loadable by skill
  ID.
- **GitHub Issues are the tracker** (user rule 2026-11-01): open work lives as
  an issue in the repository, not in `AGENTS.todo.md` or another local task
  list. Commits link their issue (`Closes #N` when finished, otherwise
  `Refs #N`); the completion history lives in git and the closed issues.
  Deliberately discarded work is closed in its issue with the rationale.
