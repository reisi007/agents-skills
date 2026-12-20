# Verifier prompt — Step 4

Dispatch a fresh non-author on the default model and its configured variant
(never a pinned higher tier). Run [triggered
specialists](specialist-reviews.md) alongside the general verifier, never
instead. Use the same range and contract. Send the filled block, not the
conversation or just an issue number. On redo substitute the round block below.

## First run — shared prompt

```
Review only; check, measure and report, never fix. Project: <absolute path>
BASE=<origin/main SHA>
TIP=<HEAD SHA>
Commission: <requested outcome and acceptance criteria>
Scope: <what may change; what must still work; explicit exclusions>
nach-verify: false

Review the whole committed, unpushed series, not the working tree or last commit:
  git log --oneline "$BASE..$TIP"
  git diff "$BASE...$TIP"
Use these SHAs for every reviewer. Read committed files with git show "${TIP}:<path>".

General: Compare the range with the commission. What's missing or out of scope?
Does each change belong here? Is this the smallest complete solution?
Check invariants, architecture, security, storage/cost math and blast radius.
Specialists triggered: <none | security, architecture, performance, accessibility, ui-review>

Within scope, trace changed behaviour to affected consumers. Look for regressions
the tests or a single commit's diff could miss: deleted protections, untested
failure paths, later edits undoing earlier fixes. Check what tests actually assert.

Gate evidence: <command, state/scope, result and quoted output per gate>
<tear: n/a (no trigger) | tear verify: repo-local command, quoted output,
 counts, seed and, on failure, replay token>
Don't re-run quoted green gates, tear included. Four exceptions (narrow if possible):
1. No independent CI for this repo/artefact, or the change will never be pushed.
2. The range edits the gate itself (tests, conftest, lint/format config):
   reported green is circular.
3. Coverage misses changed code (e.g. only touched tests ran for a shared
   change): cover at least the relevant subset; for protocol/concurrency
   changes this may mean one narrow replay of the quoted tear token or suite.
4. No quoted output or missing tear seed: request the evidence, don't run in its place.
Gates stay sequential, never duplicated. Specialists name a needed run instead
of running it alongside others.

Protect uncommitted work: no git checkout, git restore or git reset --hard
on dirty paths. Only use previously committed state, a copy, or a deliberately
documented git stash with stash pop at the end. Report any violation immediately
and in full, including what can no longer be claimed.

Report commits seen, scope checked, supporting evidence and gaps. List ALL findings
(or explicitly none): file:line | severity | expected vs actual and impact |
evidence (e.g. failing path, diff lines or command output). No unsupported claims.
Severity (ratchet-gates): critical = security boundary broken, data loss or core
path blocked for all; high = boundary weakened or core path degraded; medium =
defect with workaround; low = nit/improvement; info = observation.
End with APPROVED | CHANGES REQUIRED (specialists prefix with AREA:).
Open critical/high block approval.
```

## Redo — replace `nach-verify: false` in that prompt

Refresh the brief's HEAD SHA, gate evidence and reviewers. Don't send just the fix diff.

```
nach-verify: true
Previous round: <verdict; each finding with location, severity and failure case>
Recheck the whole amended range. For EACH prior finding report fixed or open
with evidence: trace the original failure case. A defect that merely moved is open.
Also look for regressions introduced by fixes and defects missed last round.
Report each additional finding in full as new since the last round, status open.
```

## Applying the contract

Reject a verdict without a complete report. Use the [canonical levels and
meanings](../../ratchet-gates/references/vocabulary.md); each `critical`/`high`
becomes its own fix task in the one shared Step-5 round. The gate rule applies
to every reviewer: mechanical checks are deterministic and CI independently
checks the pushed artefact.
