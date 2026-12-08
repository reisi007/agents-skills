# UX Review Prompts — Analyzer and Independent Verifier

Use these prompts when the user asks for a UX review with independent
verification. The **analyzer** produces the flow inventory and findings. The
**verifier** starts without trusting the analyzer's verdict: it reproduces the
flows from source, tests and screenshots, then records agreements and
corrections.

## Analyzer prompt

```text
Perform a UX flow review of <application / area> in <repository>.

Read the project AGENTS.md files and references/ux-review-checklist.md before
starting. Inventory every user task that changes state or produces an artifact:
create, edit, correct, delete, export, sign, mark paid, generate a receipt, etc.
Then review each task using references/ux-flow-template.md.

For every flow:
1. Trace the real code path from the entry point through frontend handler,
   API helper, route, controller and service/model to the final stored state.
2. Name defaults, derived values, validation, side effects, idempotency and
   failure/recovery.
3. Check that the user is guided toward the correct domain state and cannot
   accidentally create an invalid or duplicate booking/document.
4. Cite file:line or symbol for each claim and screenshots where available.
5. Give an OK / IMPROVE / BLOCKER verdict and a concrete next action.

Do not modify code. Return:
- a flow inventory table,
- one completed template per flow,
- a consolidated findings table (Id, Severity, Flow, File:Line, Finding,
  Suggested fix),
- explicit open questions that only an owner can decide.
```

## Independent verifier prompt

```text
Independently verify the UX review at <report path> for <application / area>.

Do not assume the analyzer is right. Start from the project AGENTS.md files,
references/ux-review-checklist.md and the cited source/screenshots. Reproduce
each non-OK flow and a representative OK flow. Run focused tests or commands
where they provide evidence, but do not change code.

For each flow:
1. Confirm or reject the reported entry point, step sequence, data flow,
   validation, side effects and final state.
2. Look for missed failure paths, duplicate entry points, inaccessible dialogs,
   data loss, silent state transitions and domain-invariant violations.
3. Record whether you agree with the verdict (yes/no), corrections, missed
   risks and your final verdict.
4. Cite file:line/symbol or a reproducible command for each disagreement.

Return:
- a verification matrix (Flow, Analyzer verdict, Verifier verdict, Agreement,
  Evidence, Correction),
- new findings the analyzer missed,
- a final recommendation: APPROVE, IMPROVE BEFORE MERGE, or BLOCK.
```

## Handoff rules

- Give the verifier the **report path**, not a pasted conclusion it is asked to
  rubber-stamp.
- The verifier may use subagents for source lookup, but must own the final
  judgment.
- Visual/pixel analysis remains with the vision-capable main agent per the
  project's delegation rules; the second agent verifies behavior and flow
  evidence, not screenshot aesthetics unless the project explicitly allows it.
- A disagreement is recorded, not averaged away. Resolve it by reproducing the
  flow or by asking the owner for a domain decision.
