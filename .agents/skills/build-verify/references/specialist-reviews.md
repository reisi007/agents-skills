# Specialist reviews — triggers, checklists, briefing templates

Open at flow Step 4 when the diff triggers a specialist. The general verifier
([`verifier-prompt.md`](verifier-prompt.md)) always runs; specialists run
**beside** it, never instead of it.

## The frame — all specialists

- **One round, several fresh sessions.** Each specialist is a new subagent
  session, never the change's author, always in the model's highest variant —
  the same rules as the general verifier. The one exception is UI: it runs on
  the main agent by design (see the UI section), whose non-OK verdicts still
  get independent verification. All are dispatched **in parallel** over the
  same object: `git diff origin/main...HEAD`.
- **Same contract.** Findings as `file:line` + canonical severity, a verdict
  line (`<AREA>: APPROVED | CHANGES REQUIRED`), no fixes by the reviewer, and
  the gates rule unchanged: mechanical gates are trusted when reported green
  with quoted output and are **not re-run** (the four exceptions in
  `verifier-prompt.md` apply). An early-stop return (`ARCH: no structural
  risk`, `a11y: not triggered`, the security briefing's one-line no-trigger
  return) counts as `APPROVED` for that area; UI per-capture verdicts roll
  up — any `defect` capture means `CHANGES REQUIRED` for UI. Parallel dispatch applies to the review
  sessions, which read and judge; gate runs stay sequential (Rule 8) — a
  specialist that believes a gate must run names it instead of running it
  beside the others.
- **Blocking, one merged fix round.** `critical`/`high` from **any** reviewer
  blocks `APPROVED`. The orchestrator merges all reports into one findings
  list (dedupe overlaps, keep the area that found it) and works every blocking
  finding in the one shared redo round (Step 5: fix → amend → re-review the
  range). Re-review = the general verifier plus each specialist that flagged a
  blocking finding; UI re-captures only the affected views/states. Conflicting
  verdicts are never averaged into a pass — reproduce, or get an owner
  decision.
- **The `Verify:` footer names every reviewer** with its round, e.g.
  `Verify: round 1 CHANGES REQUIRED (general 1 high; security 1 critical;
  architecture APPROVED) — round 2 APPROVED over origin/main...HEAD
  (general + security re-review); ratchet check green — all gates`.
- **When in doubt, dispatch.** Above the Step-2 bar (>5 files / ~80 diff
  lines) or on an architectural theme, run every specialist whose trigger
  column matches or plausibly touches the change, and name the doubt in the
  brief. A small diff with no trigger stays with the general verifier alone.

## Trigger table — any one signal dispatches that specialist

The per-section trigger lists below are canonical; this table is their index.

| Specialist | Trigger signals in the diff |
|---|---|
| Security | authn/authz, permissions, secrets/env, user-input handling, file upload/serving, dependency/lockfile changes, exposure config (CORS, debug, static serving), crypto/token handling, webhooks/external calls; or a large/architectural change crossing a trust boundary |
| Architecture | new module/service/boundary, responsibility moved, cross-module or public API/event/schema contract change, data-ownership/schema/migration change, new infrastructure/external dependency, new dependency edge (esp. upward or into internals), new shared/global state, high fan-in component touched, restructuring above the Step-2 bar |
| Performance | loop over a collection/query/endpoint, new endpoint/list/export/job, cache/memoisation change, payload/row-size growth, hot path (per-request/per-row code, middleware, serializers), sync↔async or fan-out change, new retry/timeout/polling, pool/index change |
| Accessibility | new/changed interactive elements, forms and validation, focus/keyboard/modal handling, ARIA attributes, icon-only controls, new colour/contrast/state tokens, dynamic content |
| UI (via `ui-review`) | the diff can change rendered pixels or visible DOM — markup, styles/tokens/themes, shared components, rendered content, interaction states, new views/flows (see the UI section for the no-trigger boundary) |

## Security — via the `security-review` skill

Dispatch a fresh subagent that loads the hidden `security-review` skill **by
exact ID** and follows its diff-scoped mode (its Invocation section): it
enumerates the surfaces the range creates/modifies/exposes, names that
population, proves every finding with a reproducing command, and passes the
false-positive gate. A full-repo enumeration runs only when the range
adds/exposes a new surface class or is a large architectural change. The
`security-review` skill governs method; this section is its diff-scoped
condensation — on conflict the skill wins.

**Triggers (any one):** new/changed route, resolver, job, webhook, middleware
or agent tool; authn/session/token or roles/permissions edit; trust-boundary
change (new public endpoint, external integration, outbound fetch, CORS/IAM
widening, debug exposure); user/webhook/file/env data reaching a sink (query,
shell, template, HTML, redirect, path, deserializer, mass assignment);
upload/download/serving/archive handling; secrets/config/cookie/TLS changes;
crypto/token handling; manifest/lockfile, CI, Dockerfile or IaC changes;
sensitive data newly returned/logged/cached/sent/persisted; or a control
(validation, rate-limit, audit log, CSRF, authorization) removed or weakened —
even inside a "refactor" diff.

**Check (diff-scoped; trace source → sink, one hop into callers/callees):**
server-side per-object/per-function authorization ≠ authentication, deny by
default, fail closed; IDOR/BOLA — owner/tenant comes from session or token,
never from request data, and the lookup is scoped (incl. writes/deletes, jobs
and webhooks re-checking ownership); mass assignment of `owner`/`tenant`/
`role`-like fields; injection per stack (parameterized queries, argv-array
shell, output encoding, allowlisted redirects); SSRF (scheme+host allowlist,
private/metadata IPs blocked on the resolved address, redirects re-validated)
and path traversal (canonicalize + confine); no unsafe deserialization on
untrusted data; uploads validated by content with a size cap and
generated names, private storage never listed or served unauthenticated;
no hardcoded/fallback secrets anywhere in the range (incl. tests/CI) and
never print one — a committed live secret is **rotated**, not merely deleted;
secrets/PII/tokens never in logs, errors, URLs or analytics; generic client
errors; exposure config (no credentialed `*` CORS, no prod debug tools, cookie
flags intact, TLS verification on); crypto from vetted libraries only (AEAD,
slow salted password hash, CSPRNG tokens, constant-time compares, no
MD5/SHA1/ECB/custom crypto); webhooks verified by HMAC over the **raw body**,
constant-time, **before** parsing or side effects, with replay/idempotency;
dependencies introduced by the change judged necessary, correctly named,
pinned/lockfile-consistent, CVE reachability from the changed path. A
high-risk change should carry a negative test (unauthorized/other-tenant
caller refused) — its absence on a privileged path is itself a finding.

**Severity = reach × impact** (the skill's method): unauthenticated →
authenticated low-privilege → admin-only; RCE/auth bypass/cross-tenant bulk
read/live secret → single-object access → hardening gap. Downgrade only with
an evidenced compensating control on the actual path; never inflate by
keyword. **False-positive gate before reporting:** deliberately public
minimised endpoints, token-credential flows (verify entropy/expiry/scope/
single-use instead of demanding a session), signature-checked webhooks,
framework mitigations verifiably covering the new path, client checks that
are UX-only beside a server check, fake test secrets, unreachable dependency
CVEs, UUID-plus-scoped-lookup (flag only the missing scope). Retract
unsupported findings openly.

Briefing addition:

```
You are the SECURITY verifier (fresh context, never the author). Fix nothing.
Load skill `security-review` by exact ID; scope it to changed/new surfaces in
the range only — this is a diff review, not a whole-repo audit.
Project: <path>  Task: <what>  nach-verify: <true|false + prior findings>
Range: git diff origin/main...HEAD  (list commits seen; redo = whole range)
Gates reported: <command — result with quoted output; trust, don't re-run>
Trigger check first (see triggers above); if none and no control weakened,
say so in one line — still scan removals. Trace each changed source→sink.
False-positive gate before reporting; never print a secret. Severity =
reach × impact. Every finding: file:line + severity + evidence (line/command).
Deliver: SECURITY: APPROVED | CHANGES REQUIRED, complete findings list; on
redo, one fixed/open status per prior finding with evidence.
```

Sources: OWASP Secure Code Review Cheat Sheet —
https://cheatsheetseries.owasp.org/cheatsheets/Secure_Code_Review_Cheat_Sheet.html ·
OWASP Authorization / IDOR / Webhook cheat sheets —
https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ·
https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html ·
https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html

## Architecture

Checklists distilled from current architecture-review practice (sources at the
end of this section). The general verifier already judged commission-fit and
minimality — this pass judges structure only.

**Check:** mini-graph first (touched components and every new dependency
edge; then read what the repo's ADRs/`AGENTS.md` say about those components —
the sentence the diff just made false is usually in a file it does not touch);
edge direction and cycles (incl. near-cycles); public surface vs reaching into
internals; coupling/cohesion delta with the dependent count of any changed
contract stated; contract compatibility incl. *semantic* breaks (requiredness,
nullability, enums, error shape, defaults, ordering, auth scope) — breaking
changes need versioning/deprecation or expand→migrate→contract, never a silent
in-place edit; data ownership (one writer per datum, reversible migration
phases, code rollback must not strand data in the new shape); hidden shared
state/second source of truth; dependency direction and infra lock-in;
abstraction fit (premature or leaky abstraction, duplicated invariant left
inconsistent); blast radius and rollback of the commit alone; fitness
functions (ArchUnit/import-linter/etc.) violated, bypassed, or missing for a
new boundary; docs/ADR truth.

**Severity:** `critical` — incompatible public/persisted contract shipped in
place, irreversible migration, cycle/layer inversion in a core component;
`high` — boundary violation against a documented rule, breaking change
without migration, second source of truth, high fan-in change with uncounted
dependents; `medium` — drift trend, near-cycle, premature abstraction, missing
fitness function, stale ADR sentence; taste never blocks.

**False-positive traps:** idiomatic stack patterns (composition-root wiring,
framework lifecycle, ORM entities, generated code, barrel re-exports, test
fixtures) are not violations — judge against *this* repo's documented rules,
not imported dogma; an ADR-sanctioned tradeoff is flagged only for a
missing/stale ADR (`medium`), never re-litigated as `critical`; in-diff-only
consumers already migrated = no break; two similar blocks can be cheaper than
the wrong abstraction.

Briefing addition:

```
You are the ARCHITECTURE specialist verifier. Review ONLY the structural
delta of the range, reading touched components' docs/ADRs outside the diff.
If no trigger signal fires, return exactly "ARCH: no structural risk" and stop.
Otherwise check: edge direction & cycles, public surface vs internals,
coupling delta (count dependents), contract compatibility incl. semantic
breaks, data ownership & migration reversibility, hidden shared state,
dependency direction & lock-in, abstraction fit, blast radius & rollback,
fitness-function and ADR/doc truth. Every finding: file:line, severity, the
edge or quoted rule it violates, dependent count where relevant, one-line fix.
End: ARCHITECTURE: APPROVED | CHANGES REQUIRED, plus the finding list.
```

Sources: Striff, architecture review checklist for PRs —
https://striff.io/blog/architecture-review-checklist · Continuous Architecture,
fitness functions — https://www.continuous-architecture.org/practices/fitness-functions ·
Fowler, Architecture Decision Record — https://martinfowler.com/bliki/ArchitectureDecisionRecord.html ·
Fowler/Sato, Parallel Change — https://martinfowler.com/bliki/ParallelChange.html ·
SemVer 2.0.0 — https://semver.org/

## Performance / resilience

Judge complexity and cost **from the diff**; do not demand benchmarks, do not
re-run gates. Every finding names its measured frame — `X queries/row × N
rows/request × requests/day`, `bytes/row × rows/day` — **no frame, no severity
above `medium`**.

**Check:** N+1 and per-row work (query/call/lazy-load inside a loop, linear
scan where a map/key lookup belongs); unbounded fetch (list/export without
limit/pagination/cursor, whole-table load, missing stable order); redundant
per-request/per-row recomputation; blocking sync I/O or locks held across an
await, unbounded fan-out/queue without backpressure; cache changes (key omits
a varying input — tenant/viewer/locale/flags; no staleness window or
write-invalidation; hot-key expiry without single-flight/stale-while-revalidate
→ stampede; unbounded in-process cache); timeouts (new remote call without
one, timeout ≫ downstream p99, deadline not propagated to nested calls);
retries (unbounded/immediate, no capped exponential backoff + jitter, several
retrying layers multiplying attempts, retrying non-idempotent or permanent
errors, no retry budget); storage/cost growth stated as math (incl. index
write tax and pool size vs the DB connection ceiling); new dependency weight
on the touched path.

**Severity:** `critical`/`high` only when scale × frequency makes it real —
unbounded growth on a hot or user-controlled path, retry/stampede
amplification, missing timeout on a new remote call. **Traps:** cold paths
(one-off/admin/rare branch — name the invocation frequency); bounded-small
data (state the bound; an "N+1" over 3 rows is not a finding); micro-complexity
without a frame (downgrade to `info`); a cache/index added "just in case"
with no measured bottleneck is itself a finding (staleness/write tax).

Briefing addition:

```
You are the PERFORMANCE specialist verifier. Trigger check first: if no
performance trigger signal fires, reply "PERFORMANCE: APPROVED (no trigger)"
and stop. Otherwise review ONLY the range; judge cost from the diff, do not
re-run gates or demand benchmarks. Every finding:
[severity] file:line — problem. Cost: <unit> × <scale> = <per-request/day
impact>. Evidence: <the diff lines>. Fix: <single minimal change>. Check
N+1/per-row work, unbounded queries, blocking/unbounded async work, cache
key+invalidation+stampede, timeouts/deadlines, retries, storage/cost growth.
critical/high only when scale × frequency is real; name the scale or drop it.
End: PERFORMANCE: APPROVED | CHANGES REQUIRED, plus the finding list.
```

Sources: AWS Builders' Library, timeouts/retries/backoff —
https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/ ·
Google SRE Book ch. 21–22 (overload, cascading failures) —
https://sre.google/sre-book/handling-overload/ ·
https://sre.google/sre-book/addressing-cascading-failures/

## Accessibility — code-level

Judges **code semantics in the diff**, not pixels (that is the UI section).
**Triggers:** interactive elements or custom widgets (`role=button/link/tab…`,
click handlers on non-interactive elements), icon-only controls, forms and
validation, focus/`tabindex`/skip-link handling, dialogs/menus/popovers, any
`aria-*` or `alt` change, heading/landmark/list/table restructure, colour
tokens/themes/disabled/hover/focus states, dynamic content (toasts, live
regions, spinners), animation/carousels/drag gestures, small pointer targets.

**Check (WCAG 2.2 A/AA mapped where it counts):** native semantics over ARIA —
a role is a promise of keyboard behaviour and states, a fake control without
them blocks [2.1.1, 4.1.2]; every control has an accessible name (≈ visible
text for icon-only; `placeholder`/`title` alone is not a label) [1.1.1,
2.4.4, 2.5.3]; labels associated programmatically, hints/errors via
`aria-describedby`, `autocomplete` on personal-data fields [1.3.1, 3.3.2];
keyboard operable end-to-end, no trap except intentional modal confinement
with Escape exit [2.1.1, 2.1.2]; focus visible, distinct and never obscured —
no bare `outline:none` [2.4.7, 2.4.11]; DOM order = reading order, no
`tabindex>0` [2.4.3]; dialog open moves focus inside, close/route change
restores it (never dumps to `<body>`) [2.4.3]; errors identified in text (not
colour alone), associated, `aria-invalid`, focus to summary or first invalid
field [3.3.1, 3.3.3, 1.4.1]; status/result updates in a **pre-existing**
polite live region, assertive only for urgent interruptions [4.1.3]; new
colour tokens: text ≥4.5:1 (≥3:1 large), UI/focus indicators ≥3:1, state never
by colour alone [1.4.3, 1.4.11]; informative images labelled, decorative
correctly `alt=""`/`aria-hidden` [1.1.1]; disabled pattern deliberate (native
`disabled` **or** `aria-disabled` with focus retained — never opacity-faked
while still clickable); target size ≥24×24 CSS px [2.5.8], single-pointer
alternative to dragging [2.5.7]; non-essential motion respects
`prefers-reduced-motion`.

**Severity:** `critical` = a keyboard/screen-reader user cannot complete the
task (no name, no keyboard path, focus lost/trapped, modal without exit);
`high` = A/AA failure with a workaround; `medium`/`low` = AAA/best-practice
deviations and hygiene nits. Cosmetic deviations never block. **Traps:**
decorative icons correctly `aria-hidden` beside visible text; `alt=""` on
decorative images; intentional `tabindex=-1` (programmatic focus, roving
widgets) and `aria-hidden` inert modal backgrounds without focusables;
redundant-but-harmless implicit roles (`low` — "no ARIA > bad ARIA" boundary:
redundant is a nit, a *wrong* role overriding native semantics blocks);
disabled controls are exempt from text-contrast minimums; native
`<dialog>/<details>/<progress>` need no ARIA replication.

Briefing addition:

```
You are the ACCESSIBILITY (a11y) code reviewer for ONE change, fresh context.
Scope: git diff origin/main...HEAD only; judge CODE semantics, not pixels
(a separate ui-review pass owns screenshots). Ignore untouched code.
Trigger check first: if the diff touches none of the a11y triggers, reply
"a11y: not triggered" and stop. Otherwise check the list above, mapped to
WCAG numbers. Do NOT flag: decorative aria-hidden icons, intentional
tabindex=-1, redundant-but-harmless implicit roles, disabled-control contrast.
Output per finding: file:line | severity | WCAG x.x.x | one-line defect |
concrete fix. critical/high block approval.
End: ACCESSIBILITY: APPROVED | CHANGES REQUIRED, plus the finding list.
```

Sources: WCAG 2.2 — https://www.w3.org/TR/WCAG22/ · WAI-ARIA APG, "no ARIA
is better than bad ARIA" — https://www.w3.org/WAI/ARIA/apg/practices/read-me-first/ ·
APG dialog pattern — https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ ·
axe-core rule descriptions — https://github.com/dequelabs/axe-core/blob/develop/doc/rule-descriptions.md

## UI — via the `ui-review` skill (main agent, not a subagent)

Trigger when the diff **can change rendered pixels or visible DOM**,
regardless of file type: markup/structure, styles/tokens/themes/breakpoints,
shared components (check every consumer, not only the edited screen), rendered
content (copy/i18n length, formatting, media, empty/error/loading states),
interaction states, new views/flows. Uncertain render effect → trigger;
capture is cheap, a missed layout break is not.

No capture only with a named skip reason in the merged report:
`ui-skip: logic-only` (refactor/plumbing inside UI files, no render-path
change), `ui-skip: non-rendered` (comments, tests, build config, docs),
`ui-skip: identical-render` (provably same visible length/layout; differing
length, locale or container risk → trigger instead), `ui-skip: unreachable`
(behind a flag/route/state this change does not reach — name the gate). If no
code can be stated truthfully, it is a trigger.

The main agent runs the `ui-review` skill while the code specialists review.
Handoff brief:

```
ui-review handoff — commit: <sha>  intent: <what should look different>
Views/routes: <…>  Flows touched: <…>
States: default | hover/focus | loading | empty | error | disabled | long-data/long-locale
Viewports: <supported widths incl. narrowest>  Theme/density/locale: <…>
Data/fixture: <seed/auth/deterministic content; masked dynamic bits: <…>>
Compare against: <design/spec/tokens | baseline screenshots>  Out of scope: <…>
Focus questions: <layout/token drift? states? overflow? flow clarity?>
Return: findings table + verdict per capture; critical/high block approval.
```

Return contract: the findings table of `ui-review` (`references/findings-report.md`
there — cite it, do not restate it), carrying per defect the view × state ×
viewport, expected vs found, and screenshot path. Per-capture verdict OK /
defect / unverified (never silently omit a requested capture); non-OK
verdicts independently verified at full resolution before they enter the fix
round (a downscaled full-page thumbnail is a false OK); after fixes,
re-capture **only** the affected views/states/viewports (plus consumers of a
changed shared component/token) and diff old vs new. Build-verify additions
on top of that contract: the roll-up (any `defect` capture = UI
`CHANGES REQUIRED`, see the frame) and the severity policy — canonical
`critical`/`high` block approval like code findings; `medium` is fixed in
this round unless explicitly deferred; `low`/`info` are notes only.

Sources: NN/g severity ratings — https://www.nngroup.com/articles/how-to-rate-the-severity-of-usability-problems ·
Percy visual regression guide — https://percy.io/blog/visual--regression-testing ·
Playwright screenshots (consistent environment, masking) —
https://playwright.dev/docs/test-snapshots
