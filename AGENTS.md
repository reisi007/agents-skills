# agents-skills — reisi007/agents-skills
- Commissioned git changes: follow `build-verify` (`.agents/rules/build-verify.md`), including review and `Verify:`.
- After each pull, load hidden skill `agent-config` by exact ID. Follow §8:
  check inline duties, skill registration, commands, MCP and hooks; reapply locally.
- Keep only rules here. Conventions, decisions, rationale and measurements go
  in `README.md` or `.agents/rules/`; settled history in git.
- Track each self-contained change in one GitHub issue with an assignee and
  one `severity:` label (critical/high/medium/low/info). No file-based backlog.
- Use `<type>/<slug>`, never commit or push directly to `main`. One Conventional
  Commit per task; stage and commit explicit paths only (never `git add -A`);
  inspect `git show --stat`. Amend only your own unpushed commit.
- Install `ratchet` from ratchet-cli releases. Run `ratchet check` and
  `ratchet report --format md`.
- Conventional PR title; body includes `Closes #N` and verification.
  Keep branch up to date; require green `budget`; squash via `gh pr merge`
  without `--admin`.

## Content

- English for code, comments, docs, skills and rules. Only our portable skills
  and rules here; project-specific skills stay in their projects. Leave
  third-party packs where installed and untranslated (`agent-config` §7).
- Keep tests in `tests/<skill>/`, outside `.agents/`. No CodeGraph index,
  `codegraph init` or pre-commit hook in this skills/docs/helpers repo.
- Measure with `wc -l`: aim for ~60 lines per `.agents/rules/*.md`, ~150 per
  `SKILL.md`. Split rather than pad; drop redundant pointers. Justify overruns,
  move detail to `references/*.md` (uncapped) and say what to read when.
