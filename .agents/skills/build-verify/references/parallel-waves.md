# Parallel waves — several builders, one integration, one push

Open at commission/planning time, **before the first builder is dispatched** —
and only through the exceptional gate below. This is an execution shape **across**
Steps 2–6, not a replacement for them: per-worktree implementation is Step 2
multiplied, wave commits are Step 3 multiplied, and the single combined review
and push are Steps 4–6 run once over the integrated range. **The single-wave
flow (Steps 0–6, one checkout) is the default for everything, large work
included** — large means a builder subagent (Step 2), not waves.

## When to run waves, when not

**Multiple worktrees are the exception, never an optimisation the orchestrator
reaches for on its own.** Several independent waves merely *being possible*,
the size of the task, available subagents, or "this would be faster" never
justify them — independence is a precondition below, not a trigger. Run waves
only when **one exceptional trigger is named in writing before the first
worktree is created** (ledger, first line) **and** every precondition holds:

- **Unavoidable long CI** — a *measured* cycle on the order of tens of minutes
  (an observed ~40-minute cycle makes one push, and one CI run, per wave
  unaffordable) **and** no cheaper serial shape avoids the repetitions
  (separate pushes, path filters/sharding, or serial waves combined into one
  push). A long cycle on a single wave buys nothing.
- **Explicitly demanded very high parallelism** — the user's explicit demand
  for very high parallelism in this commission. Quote it in the ledger. Never
  infer it from task size, independence, capacity, or urgency.

Preconditions (both triggers): the waves are truly independent with known
seams or stubs between them, the base SHA is known-good, and the expected
saving clearly exceeds the integration and cleanup cost — if the saving cannot
be stated, it does not exist yet.

Do not run waves when the task is small (trivia or a single builder,
Step 2), when all waves edit one tightly coupled surface with no stub boundary
between them, or when the seams are unknown until implementation starts —
discover the seam in one serial wave first, then re-evaluate this gate.
Read-only parallelism (reviewers, specialists, builders reporting into one
checkout in sequence) needs no worktree and never triggers one. **When in
doubt, stay single-wave or ask the user** — asking is cheaper than unpicking
worktrees nobody justified.

```
known-good base SHA ─┬─ wave A worktree  (builder, uncommitted)
                     ├─ wave B worktree  (builder, uncommitted)
                     └─ wave C worktree  (builder, uncommitted)
orchestrator commits each wave → cherry-pick in dependency order onto the
integration tree → regenerate generated files once → combined local gate once →
fresh verifier over origin/main...HEAD → footer rewrite → single push →
watch CI → remove worktrees
```

Keep a one-line-per-wave ledger from the first dispatch — wave, worktree path,
base SHA, wave commit SHA, cherry-pick position, status — preceded by its first
line: the exceptional trigger (measured CI time, or the quoted explicit demand
for very high parallelism) and why serial execution is unaffordable. No first
line, no worktree: the ledger is the only thing that makes revert, bisection,
and cleanup mechanical later.

## Worktree per wave

- Create one worktree per wave from a **known-good integrated base**: a SHA
  that is pushed, or locally gated and committed. Never branch wave work off an
  unverified dirty checkout. Detached HEAD at that SHA is fine:
  ```sh
  git worktree add --detach <wave-path> <base-sha>
  ```
- Builders work **uncommitted in their own worktree only**. Never edit the main
  checkout or another wave's tree; reading them is allowed, mutating them is not.
- Installs are per-worktree; a shared package store (e.g. a shared pnpm store)
  is fine, but install artifacts stay untracked or ignored — check
  `git status --porcelain` in the wave tree before any commit, and never let
  install churn (cache directories, resolution-only lockfile noise) ride into a
  wave commit. A lockfile change is wave content only when the wave deliberately
  changes dependencies.

## Wave commits by the orchestrator

- After a builder reports, the **orchestrator** commits that wave **inside its
  own worktree**, with explicit paths only. Generate the path list from
  `git status --porcelain` minus ignored junk; never `git add -A`, never a bare
  `git commit` (Step 3's path-commit clause applies per worktree).
- `git show --stat` before committing. Conventional message, footer
  `Verify: pending` — the review happens once, at integration (below).
- **One commit per wave.** This is what makes every wave individually
  revertible: a bad wave is one `git revert`, not archaeology.
- Record the wave commit SHA in the ledger immediately. Builders never commit,
  stage for the orchestrator, cherry-pick, or push.

## Integration worktree and cherry-pick order

- Integrate onto a **separate integration tree** based on the same base SHA. If
  the main checkout is occupied (another builder or session is working there),
  integration happens in its own worktree and lands on main only at push time.
- Cherry-pick the wave commits in **dependency order**: docs corrections first,
  then disjoint waves, then feature waves, then cross-wave wiring **last**.
  Independent work first surfaces cheap conflicts early; coupling last can
  absorb every conflict the earlier picks produced.
- Resolve conflicts in the integration tree only, per file class below. Never
  edit a wave worktree after its commit to "fix the pick" — the wave commit is
  history; corrections are new commits.
- Cross-wave wiring is its own separate commit on the integration tree, with a
  regression test that exercises the seam the waves could not test alone.

## Conflicts, by file class

| Class | Prescription |
|---|---|
| Generated files (i18n catalogs, lockfiles, generated docs) | Take the integration side during the pick (`git checkout --ours <file>` in a cherry-pick conflict) and **regenerate once at the end** from the integrated sources. Never hand-merge a generated file. After regenerating, inspect the diff: it must be exactly the union of the waves' source changes — if it is more, the sources diverge and that is fixed in sources, not in the output. |
| Docs edited by several waves | **Merge all intents manually.** Read both waves' passages in full, keep every fact each wave added, reconcile only the wording. Side-picking a doc silently deletes the other wave's correction. |
| Shared files/services (logic or config several waves touch) | **Keep both behaviours.** Read both intents, graft what each side added into the other, and never resolve by wholesale `--ours`/`--theirs`. If the merged behaviour needs a decision neither wave took, that decision is the cross-wave wiring commit — named, reviewed, tested at the seam. |
| Cross-wave dependency found mid-flight | The earlier wave ships a **stub plus a documented hook** (a named extension point, an explicit TODO/issue reference); the integration wiring commit connects the stub to the later wave. A builder never invents the other wave's API ad hoc beyond the agreed stub. |

A file that fits no class is treated as a shared file — the most conservative
prescription wins.

## Gate-file hygiene

If a wave touches gate files (test or lint configuration, `ratchet` config or
baseline, CI workflows), the orchestrator **splits the wave into a gate-only
commit before the product commit** (the gates-untouched rule): gate files in
the first commit, product changes restated on top in the second. A deliberate
baseline raise belongs in the gate-only commit with its reason — never smuggled
inside a product commit, where it would look like the product passing its own
edited gate. In the cherry-pick order the gate commit lands first.

## Gate economics: one combined gate, one push

- Run the **full combined local gate once** in the integration tree before the
  single push: regenerate generated files, lint, build/typecheck, the **full**
  unit suite, targeted suites for every touched area, and the repo's ratchet
  gate (`ratchet check` where configured). Quote each result. This replaces one
  long CI cycle per wave — the CI run that remains is the one on the exact
  pushed integration head.
- Builders run only fast, targeted checks in their own worktree. The expensive
  proof is concentrated at integration, where the seams exist. Verification
  runs stay **sequential** even across waves (Rule 8): never run a full suite
  in a wave tree while the integration gate runs — CPU oversubscription turns
  timings into noise and budgets into fiction.
- Preserve the build-verify order at the integration level: a **fresh verifier
  in the highest variant** over the combined range `origin/main...HEAD`
  (contract in [`verifier-prompt.md`](verifier-prompt.md)), footer rewrite on
  the integration head, then push, then watch CI on the exact SHA. Per-wave
  review would re-check states that integration immediately supersedes.
- Keep the repo's own branch/PR policy (Step 6) unchanged: parallel waves
  change how commits are produced locally, never how they land remotely.

## CI red, handled in parallel

- Diagnose from **one run's logs across all shards and jobs first**: quote the
  errors, group them by root cause, and only then edit. Shard-local fixes
  without the cross-shard picture repair symptoms in one shard while the same
  cause fails three others.
- Fix **classes, not instances**. Per root cause, decide product bug versus
  spec/test bug before touching anything. Never weaken the gate or the product
  to force green — no deleted or skipped tests, loosened assertions, or widened
  tolerances whose only justification is a passing run.
- Fixes land as their own commits and are cherry-picked onto the integration
  tree, conflicts resolved there per file class. Re-run the combined local
  gate before re-pushing. Pushed commits are not amended to absorb a CI fix
  except under the conditions in [`amend.md`](amend.md) — and a repo policy
  stricter than that always wins.

## Fallback without history rewrite

- Every wave is its own commit, so fallback granularity exists by construction.
- If the combined head goes red in CI with no quick qualified fix, **deploy the
  last approved SHA from a temporary checkout/worktree** (detached at that SHA)
  instead of rewriting pushed history to make the branch look deployable.
- To bisect, revert single wave commits on the target branch — forward commits
  that name the wave they undo. Never `reset` or force-push a shared branch to
  find the bad wave.
- Rewriting pushed history is almost never available here: the commands in
  [`amend.md`](amend.md) require one fresh own commit with nothing on top, and
  an integration head carrying many waves meets none of that.

## Cleanup — the mandatory closing step

After successful integration and push (and merge, where the repo policy
requires a PR):

```sh
git worktree remove <wave-path>     # per wave
git worktree prune
git branch -d <stale-wave-branch>   # where wave branches were used
git worktree list                   # only live trees remain
```

- A wave tree is **never deleted before its commit is reachable from the
  integration branch** — check `git merge-base --is-ancestor <wave-sha>
  <integration-branch>` first. Unreachable work in a deleted worktree is
  unrecoverable work.
- Cleanup is part of the task, not a favour for a later session. If it must be
  deferred (CI still red, bisection pending), the report names every live wave
  worktree and why it survives; deferred is recorded, never silent.

## Builder briefs for parallel waves

Every wave brief names, in addition to the normal Step 2 specification:

- **Its worktree path and base SHA**, and the read-only status of the main
  checkout and all sibling wave trees (read freely, edit never).
- **The no-commit rule**: work stays uncommitted in the wave worktree; the
  report lists changed paths from `git status --porcelain`. The orchestrator
  commits.
- **The measured environment pitfalls to reuse** — install quirks, store
  sharing, the test commands that actually run in a worktree, suites known red
  for unrelated reasons. Builders record every **new** pitfall in their report;
  the orchestrator applies it to later briefs and to the integration step, so
  each wave starts smarter than the previous one.
- **Fast local checks** to run, with the exact output to quote. The full
  combined gate is the orchestrator's, at integration — a builder quoting a
  full-suite run from a wave tree has spent the expensive resource in the
  place where it proves least.
- **Stubs and hooks** the wave introduces for cross-wave dependencies, named
  in the report so integration wires exactly what was promised.
