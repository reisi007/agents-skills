# UX Flow Review Checklist

Use this checklist **in addition to** the visual checklist. A flow is the
smallest set of user actions and system reactions that completes one user
goal. Review the code and, where available, the captured screenshots/video of the
real flow. Do not infer behavior from isolated labels alone.

## 1. Goal and entry point

- Is the user goal named in the user's language, not in implementation terms?
- Is the entry point visible, specific and placed where the user expects it?
- Does the entry point say what happens (e.g. "Rechnung erstellen" instead of
  "Neu") rather than merely opening a generic form?
- Is there exactly one obvious path, or a deliberate choice with clear
  consequences?
- Are view-only pages kept view-only, with inputs behind an explicit action or
  dialog?

## 2. Sequence and progress

- Can the user complete the goal without leaving the flow for unrelated tasks?
- Are the steps ordered by what the user knows, not by database structure?
- Does the system ask only for information it cannot derive itself?
- Are defaults meaningful, safe and visibly editable?
- Are required and optional inputs visually and semantically distinct?
- Does the flow avoid repeated entry of the same data?

## 3. Domain clarity and language

- Are labels domain-correct and unambiguous for the target user?
- Are internal codes, foreign keys, provider states and implementation terms
  hidden from the user?
- Are units, sign conventions and amounts explicit (`Cent` vs `Euro`,
  `Einnahme` vs `Entnahme`, business vs private)?
- Are percentages shown as percentages and durations as years/months?
- Does the help text explain **why** a value matters and what it changes?
- Are errors in the UI language and free of blame?

## 4. Error prevention

- Are constraints enforced before submission (`required`, min/max, step,
  date validity, whole-cent money)?
- Does the UI prevent impossible domain states rather than repairing them
  silently?
- Are destructive actions clearly separated and confirmed?
- Are booked/finalized records protected from accidental mutation?
- Does a wrong classification offer a safe hand-off that preserves already
  entered data?
- Can the user inspect the derived outcome before committing?

## 5. Recovery and feedback

- Does every submission produce visible success, failure or progress feedback?
- Do errors identify the field and a concrete next action?
- Are server errors preserved when they are more actionable than a generic
  message?
- Is retry safe (idempotent, no duplicate booking/document)?
- Are stale data and loading states explicit?
- Can the user recover without losing their input?
- Does Escape/close work and does focus return to the trigger?

## 6. State transitions and background effects

- Are state transitions explicit (`unbezahlt` → `bezahlt` with payment date)
  and auditable?
- Are silent backfills/backdating avoided?
- Are automatic side effects (Entnahme, Eigenbeleg, document generation,
  journal entry) explained in plain language before confirmation?
- Is it clear which background effects have already happened and how to undo
  them, if undo is allowed?
- Does the end state match the user's mental model and the accounting contract?

## 7. Accessibility and responsiveness

- Is the flow keyboard-completable, with a focus trap in dialogs?
- Are labels programmatically associated and free of unrelated hint text?
- Is the reading order logical at mobile and desktop widths?
- Are wide data views usable on small screens without losing context?
- Are status, error and success messages announced (`role=status`/`alert`)?
- Are contrast, target size and dense layouts reviewed against the visual
  checklist?

## 8. Verification

- Does a unit test cover validation, payloads and derived values?
- Does a backend feature test cover the authoritative invariant and
  brand-isolation boundary?
- Does an E2E test cover the real entry point, dialog, submission and final
  state?
- Is the security/signature/export boundary proven on the server, not only by
  hiding a button?
- Could a second agent reproduce the flow and reach the same conclusion from
  the cited code and screenshots?

## Verdict

For each flow, record one of:

- **OK** — the goal is clear, the flow is safe and complete, no blocking issue.
- **IMPROVE** — usable but has avoidable friction or ambiguity.
- **BLOCKER** — cannot complete the goal safely, loses data, violates a
  domain invariant, or exposes an inaccessible/dead end.

Every non-OK verdict needs a cited source location or screenshot and a concrete
next action.
