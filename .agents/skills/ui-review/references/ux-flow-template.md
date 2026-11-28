# UX Flow Review Template

Copy one block per user task. Cite real symbols, routes, components and
screenshots; do not invent behavior.

```markdown
## Flow: <user goal in the user's language>

- **User / role:** <who performs this task?>
- **Entry point:** <button/link/route + file:line>
- **Preconditions:** <data, permissions, year/month, required documents>
- **Trigger:** <what makes the user start?>
- **Goal / success:** <observable end state>

### Happy path

| Step | User action | System response | Evidence |
|---|---|---|---|
| 1 | ... | ... | file:line / screenshot |
| 2 | ... | ... | file:line / screenshot |

### Data and automation

- Inputs the user must provide: ...
- Values derived/defaulted by the system: ...
- Background side effects (document, entry, audit, booking): ...
- What the user sees after the side effect: ...
- Idempotency / replay behavior: ...

### Failure and recovery

| Failure | Detection point | User-facing feedback | Recovery | Evidence |
|---|---|---|---|---|
| validation | ... | ... | ... | ... |
| server/network | ... | ... | ... | ... |
| domain state (booked, signed, paid, private/business) | ... | ... | ... | ... |

### UX assessment

- Clarity of goal and entry point: OK / IMPROVE / BLOCKER — why
- Step order and cognitive load: OK / IMPROVE / BLOCKER — why
- Defaults and error prevention: OK / IMPROVE / BLOCKER — why
- Feedback and recovery: OK / IMPROVE / BLOCKER — why
- Accessibility: OK / IMPROVE / BLOCKER — why
- Domain correctness and background effects: OK / IMPROVE / BLOCKER — why

### Verdict

**OK | IMPROVE | BLOCKER**

Recommended next action:
- ...

### Independent verification (second agent)

- Reviewer: ...
- Reproduced from: <commands / screenshots / symbols>
- Agrees with verdict: yes / no
- Corrections or missed risks:
- Final verdict:
```

## Flow inventory prompt

Before reviewing individual flows, list the tasks the application supports.
For each one, record its entry point and whether it is view-only, input,
submission, state transition, export, correction or deletion. Missing tasks and
duplicate entry points are findings too.
