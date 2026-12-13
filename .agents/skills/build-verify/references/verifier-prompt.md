# Verifier prompt — contract and templates

Open when briefing the verifier (flow Step 4: the review of the unpushed range).

## The contract

- The verifier is **never the implementer of the same task** — its fresh context
  is the whole point of the loop.
- It fixes nothing. It checks, measures, and reports findings.
- It never destroys uncommitted work: `git checkout`, `git restore`, and
  `git reset --hard` on paths with uncommitted changes are forbidden. Admissible
  only: the state was committed beforehand, work on a copy, or a deliberately
  documented `git stash` with `stash pop` at the end. A violation is reported
  immediately and completely — including which statement can no longer be made
  afterwards.
- **It reviews the whole unpushed range, not the last commit.** The object is
  `git diff origin/main...HEAD` plus `git log --oneline origin/main..HEAD`: a
  single commit's diff cannot show that a later round undid an earlier fix, and
  the series is what gets pushed.
- **It checks the substance, not the gates.** The verifier reviews the range
  against the commission, the architecture/security posture, the storage/cost
  math, and the blast radius; a gate the implementer reported green **with
  quoted output** is trusted and **not re-run** (see "Gates" below).
- Findings as `file:line` plus a severity — the levels and their meanings come
  from the canonical vocabulary (`ratchet-gates`, `references/vocabulary.md`).
  `critical`/`high` block `APPROVED` and become their own fix tasks. A verdict
  without a complete findings report is not accepted.
- **Triggered specialists run beside it, not instead of it** — when Step 4
  triggers them (trigger table: [`specialist-reviews.md`](specialist-reviews.md)),
  each specialist gets this same contract over the same range with its own
  checklist, dispatched in parallel; all findings merge into the one Step-5
  fix round. The sessions run together, gate re-runs (below) stay sequential —
  no two reviewers run the same gate.
- Every run is explicitly flagged. Without a reference to the previous round, a
  redo run cannot tell whether a finding was fixed or merely moved — so on
  `nach-verify: true` the verifier reports per prior-round finding: `fixed` or
  `open`, with the evidence for each, plus a check that no fix merely moved the
  finding. A finding that was not in the previous round is **new since the
  last round** — it is reported like any other finding, with the status `open`.

## Gates — the verifier's default is not to run them

The mechanical gates are not the verifier's job: a second run only reproduces
what was already reproduced. Its value lies in what a gate **cannot** check —
does the diff fulfil the commission, do the invariants hold, does the
storage/cost math, how far does the blast radius reach.

- **Green with quoted output is trusted.** Reported that way, the gates are not
  re-run: they are deterministic, and where the repo has CI, CI runs them on the
  **pushed** artefact — a more independent system than a verifier subagent, on
  what actually persists.

Four cases where a second run — narrowed where that suffices — has real value:

1. **No CI for this repo or artefact** (or the change is never pushed): then no
   independent gate run exists.
2. **The change touches the gates themselves** — tests, `conftest`, lint/format
   config: a "green" report is then circular (whoever edits the tests reports
   that the tests pass).
3. **The report does not cover the changed surface** — e.g. only the touched
   test files ran while the change sits in shared code: then at least the
   relevant subset.
4. **No output quoted**: that is a claim, not evidence — the verifier demands
   the output instead of standing in for it.

Tear verify (skill Step 2) is a mechanical gate like the others: a triggered
tear run quoted with repo-local command, counts and seed — and a replay
token on failure — is trusted and not re-run. The four exceptions apply
unchanged; in particular a protocol/concurrency diff whose report does not
cover the changed surface (exception 3) may justify one narrow replay of the
quoted token or suite, and a tear claim without output or seed falls under
exception 4. The same holds for every reviewer, specialists included: on a
triggered security review of a protocol/parser/concurrency surface, the
security reviewer checks the quoted tear run under this rule — trusted when
quoted, replayed narrowly only under the exceptions — instead of restating
or ignoring it.

## Template — first run (`nach-verify: false`)

```
Project: <path>   Task: <what>
nach-verify: false
Range: git diff origin/main...HEAD  (list the commits you saw)
Gates reported: <command — result, with the quoted output; tear verify:
  <quoted run, or `tear: n/a (no trigger)`>>
Specialists triggered: <none | security, architecture, performance, accessibility, ui-review>

Check: the range against the commission — completeness, smallest change, does it
belong here; the gates only under one of the four exceptions above.
Deliver: verdict APPROVED | CHANGES REQUIRED, findings with file:line + severity.
Assert nothing you cannot evidence.
```

## Template — redo run (`nach-verify: true`)

```
Project: <path>   Task: <what>
nach-verify: true
Previous round: <last verdict + finding list>
Range: git diff origin/main...HEAD  (the amended range, not the delta since
  the last review — a fix that moved the finding shows only there)
Gates reported: <command — result, with the quoted output; tear verify:
  <quoted run, or `tear: n/a (no trigger)`>>
Specialists triggered: <none | security, architecture, performance, accessibility, ui-review>

Check: the range against the commission; the gates only under one of the four
exceptions above.
Deliver: verdict APPROVED | CHANGES REQUIRED, findings with file:line + severity,
plus one status per prior finding — fixed / open — with the evidence you base it
on, and a check that no fix merely moved the finding.
Assert nothing you cannot evidence.
```
