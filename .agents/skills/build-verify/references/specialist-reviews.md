# Specialist reviews — Step 4

## Trigger table — dispatch on any one signal in `origin/main...HEAD`

Keep the general verifier. Add matching areas in parallel; read Dispatch and
only the matching sections. Small diff, no trigger → general alone. In doubt,
dispatch: above 5 files / ~80 diff lines or on an architectural theme, include
plausible matches and name the uncertainty in the brief.

| Area | Changed surface (include removals and refactors) |
|---|---|
| Security | Route/resolver/job/webhook/middleware/agent tool; auth, sessions, cookies, TLS, roles, permissions, secrets, env, crypto, tokens; user input, file handling, external calls, sensitive data, config/exposure (CORS, debug, static serving), manifest/lockfile, dependencies, CI, Dockerfile, IaC; changed or crossed trust boundary, weakened control. |
| Architecture | New module/service/boundary, infrastructure, external dependency, edge (especially upward or into internals) or shared/global state; moved responsibility; changed cross-module or public API/event/schema contract, data ownership, schema or migration; high fan-in component touched; restructuring above the Step-2 bar. |
| Performance | Loop over collection/query/endpoint; new endpoint/list/export/job; cache/memoisation, payload/row growth, hot path (per request/row, middleware, serializer), sync↔async, fan-out, pool/index change; new retry/timeout/polling. |
| Accessibility | Interactive elements (including icon-only controls), forms/validation, focus/keyboard, dialogs/menus/popovers, ARIA/alt, document structure, colour/contrast/themes/states, dynamic content, motion, dragging or small targets. |
| UI (`ui-review`, main agent) | Possible pixel or visible DOM change in any file: markup, styles/tokens/themes, shared component, rendered content, interaction state, view or flow. Uncertain → capture. |

Skip captures only with a truthful code in the merged report:
`ui-skip: logic-only` (UI refactor/plumbing without a render-path change),
`ui-skip: non-rendered` (comments, tests, build config, docs),
`ui-skip: identical-render` (provably same visible length/layout; length,
locale or container risk → capture), `ui-skip: unreachable` (name the flag,
route or state this change doesn't reach). No fit → capture.

## Dispatch

For each code area use a fresh non-author session on the default model and its configured variant.
In the [shared first or redo prompt](verifier-prompt.md), replace `General:`
through `Specialists triggered:` with this block **and the matching section
below**, including checklist and traps but not Sources:

```
Area: <SECURITY | ARCHITECTURE | PERFORMANCE | ACCESSIBILITY> only.
Trigger: <matching table row>. Why here: <changed path/behaviour or doubt>.
First run only: if the trigger is absent, use the area's stop reply.
On redo, even if the trigger disappeared, ignore all stop instructions
and report each prior finding with evidence before giving a verdict.
```

First-run stop replies count as `APPROVED`. Only reviews run in parallel: specialists
name any needed gate under the four exceptions; runs stay sequential (Rule 8).
UI runs on the main agent alongside them, with independent checks of non-OKs.

Merge reports once: deduplicate, keep area attribution. Any `critical`/`high`
blocks `APPROVED`; reproduce conflicting verdicts or get an owner decision,
never average them into a pass. Fix all blockers together (Step 5: fix → amend
→ re-review the range). Repeat general plus only the specialists that flagged
blockers; UI re-captures affected cases only. Name every reviewer by round:

```
Verify: round 1 CHANGES REQUIRED (general 1 high; security 1 critical;
architecture APPROVED) — round 2 APPROVED over origin/main...HEAD
(general + security re-review); ratchet check green — all gates
```

## Security — via the `security-review` skill

Load hidden `security-review` by exact ID. Use Invocation → diff-scoped;
that skill governs method on conflict. Include authn/authz and sessions;
public endpoints, integrations/outbound fetches, CORS/IAM widening, debug
and static serving; user/webhook/file/env data reaching a sink (query, shell,
template, HTML, redirect, path, deserializer, mass assignment); uploads,
downloads, serving, archives; cookies/TLS, manifests; sensitive data newly
returned/logged/cached/sent/persisted. Check trust boundaries even in large
architectural changes. Scan removals for weakened validation, rate limits,
audit logs, CSRF or authorization. No trigger and no weakened control → say
so in one line and stop.

Enumerate and name the population created, modified or exposed by the range.
Enumerate the whole repo only for a new/newly exposed surface class or a large
architectural change. Prove each finding with a reproducing command and its
output; never print secrets. On protocol/parser/concurrency changes check
the quoted tear evidence under the shared gate rules.

**Trace each changed source → sink, one hop into callers/callees:**

- Server-side per-object/per-function authorization ≠ authentication. Deny by
  default, fail closed. IDOR/BOLA: owner/tenant from session or token, never
  request data; scoped lookup including writes/deletes; jobs and webhooks
  re-check ownership. Check mass assignment of `owner`/`tenant`/`role`-like fields.
- Injection per stack: parameterized queries, argv-array shell, output encoding,
  allowlisted redirects. SSRF: allowlist scheme+host, block private/metadata IPs
  on the resolved address, revalidate redirects. Canonicalize and confine paths;
  no unsafe deserialization of untrusted data.
- Validate uploads by content, cap size, generate names. Never list or serve
  private storage unauthenticated.
- No hardcoded/fallback secrets (even tests/CI); **rotate** committed live
  secrets, don't just delete. No secrets/PII/tokens in logs, errors, URLs or
  analytics. Generic client errors. No credentialed `*` CORS or prod debug
  tools; cookie flags intact, TLS verification on.
- Vetted crypto libraries only: AEAD, slow salted password hash, CSPRNG tokens,
  constant-time compares; no MD5/SHA1/ECB/custom crypto. Verify webhook HMAC
  over the **raw body**, constant-time, **before** parsing or side effects;
  check replay/idempotency.
- New dependencies: necessary, correctly named, pinned/lockfile-consistent;
  check CVE reachability from the changed path.
- High-risk changes should test rejection of unauthorized/other-tenant callers.
  Missing negative test on a privileged path = finding.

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

Sources: OWASP Secure Code Review Cheat Sheet —
https://cheatsheetseries.owasp.org/cheatsheets/Secure_Code_Review_Cheat_Sheet.html ·
OWASP Authorization / IDOR / Webhook cheat sheets —
https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ·
https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html ·
https://cheatsheetseries.owasp.org/cheatsheets/Webhook_Security_Cheat_Sheet.html

## Architecture

First run without a trigger → return exactly `ARCH: no structural risk` and stop. Judge only
the structural delta; leave commission-fit and minimality to general. For each
finding cite the edge or quote the violated rule, count affected dependents
where relevant and suggest a one-line fix.

**Check:**

- Map touched components and every new dependency edge first. Read their
  ADRs/`AGENTS.md` even outside the diff: which documented claim is now false?
- Check edge direction, cycles and near-cycles, public surface vs internals,
  infrastructure lock-in and coupling/cohesion delta. Count dependents of each
  changed contract.
- Check semantic breaks: requiredness, nullability, enums, error shape, defaults,
  ordering, auth scope. Require versioning/deprecation or expand→migrate→contract
  for breaking changes, never silent in-place edits.
- One writer per datum, no hidden shared state or second source of truth.
  Migration phases reversible; code rollback must not strand new-shape data.
- Look for premature/leaky abstractions and inconsistent duplicated invariants.
  Check blast radius and rollback of the commit alone, docs/ADR accuracy and
  fitness functions (ArchUnit/import-linter/etc.) violated, bypassed or missing
  for a new boundary.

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

Sources: Striff, architecture review checklist for PRs —
https://striff.io/blog/architecture-review-checklist · Continuous Architecture,
fitness functions — https://www.continuous-architecture.org/practices/fitness-functions ·
Fowler, Architecture Decision Record — https://martinfowler.com/bliki/ArchitectureDecisionRecord.html ·
Fowler/Sato, Parallel Change — https://martinfowler.com/bliki/ParallelChange.html ·
SemVer 2.0.0 — https://semver.org/

## Performance / resilience

No trigger → reply `PERFORMANCE: APPROVED (no trigger)` and stop. Judge
complexity and cost **from the diff**; don't demand benchmarks or re-run gates.
For each finding cite the diff lines, show `unit × scale = impact/request or
day` (e.g. queries/row × rows/request × requests/day, bytes/row × rows/day)
and suggest one minimal fix. No measured frame → at most `medium`.

**Check:**

- N+1 queries/calls/lazy loads in loops, linear scans instead of map/key
  lookups, redundant per-request/row work. Unbounded lists/exports without
  limit/pagination/cursor, whole-table loads, missing stable order.
- Blocking sync I/O, locks held across await, unbounded fan-out/queues
  without backpressure.
- Cache keys missing varying inputs (tenant/viewer/locale/flags), no staleness
  window or write-invalidation, hot-key expiry without single-flight or
  stale-while-revalidate (stampede), unbounded in-process cache.
- New remote calls without timeout, timeout ≫ downstream p99, deadlines not
  propagated to nested calls.
- Immediate/unbounded retries, missing capped exponential backoff + jitter or
  retry budget, layers multiplying attempts, non-idempotent retries or
  retrying permanent errors.
- Quantify storage/cost growth, including index write tax and pool size vs DB
  connection ceiling. Check new dependency weight on the touched path.

**Severity:** `critical`/`high` only when scale × frequency makes it real —
unbounded growth on a hot or user-controlled path, retry/stampede
amplification, missing timeout on a new remote call. **Traps:** cold paths
(one-off/admin/rare branch — name the invocation frequency); bounded-small
data (state the bound; an "N+1" over 3 rows is not a finding); micro-complexity
without a frame (downgrade to `info`); a cache/index added "just in case"
with no measured bottleneck is itself a finding (staleness/write tax).

Sources: AWS Builders' Library, timeouts/retries/backoff —
https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/ ·
Google SRE Book ch. 21–22 (overload, cascading failures) —
https://sre.google/sre-book/handling-overload/ ·
https://sre.google/sre-book/addressing-cascading-failures/

## Accessibility — code-level

Judge **changed code semantics only**, not untouched code or pixels (`ui-review`
owns screenshots). Include interactive elements and custom widgets
(`role=button/link/tab…`, click handlers on non-interactive elements), icon-only
controls, `tabindex`/skip links, any `aria-*` or `alt` change, heading/landmark/
list/table restructure, colour tokens and disabled/hover/focus states, toasts,
live regions, spinners, animation and carousels. No trigger → reply
`a11y: not triggered` and stop. For each finding give the WCAG number,
one-line defect and concrete fix.

**Check (WCAG 2.2 A/AA):**

- Prefer native semantics. Custom controls missing their role's keyboard
  behaviour or states block [2.1.1, 4.1.2]. Every control needs an accessible
  name (≈ visible text for icon-only); `placeholder`/`title` alone is not
  a label [1.1.1, 2.4.4, 2.5.3].
- Associate labels programmatically, hints/errors via `aria-describedby`;
  use `autocomplete` for personal data [1.3.1, 3.3.2]. Identify errors in text,
  not colour alone; associate them, set `aria-invalid`, focus summary or first
  invalid field [3.3.1, 3.3.3, 1.4.1].
- Keyboard path end-to-end, no trap except intentional modal confinement with
  Escape exit [2.1.1, 2.1.2]. Visible, distinct, unobscured focus; no bare
  `outline:none` [2.4.7, 2.4.11]. DOM order = reading order, no `tabindex>0` [2.4.3].
  Dialog open moves focus inside; close/route change restores it, never to
  `<body>` [2.4.3].
- Status/results in a **pre-existing** polite live region; assertive only for
  urgent interruptions [4.1.3]. Label informative images; decorative ones
  use `alt=""`/`aria-hidden` [1.1.1].
- New colour tokens: text ≥4.5:1 (≥3:1 large), UI/focus indicators ≥3:1;
  never signal state by colour alone [1.4.3, 1.4.11]. Native `disabled` or
  `aria-disabled` retaining focus, never opacity alone while still clickable.
- Targets ≥24×24 CSS px [2.5.8], single-pointer alternative to dragging [2.5.7].
  Non-essential motion respects `prefers-reduced-motion`.

**Severity:** `critical` = a keyboard/screen-reader user cannot complete the
task (no name, no keyboard path, focus lost/trapped, modal without exit);
`high` = A/AA failure with a workaround; `medium`/`low` = AAA/best-practice
deviations and hygiene nits. Cosmetic deviations never block. **Don't flag:**
decorative icons correctly `aria-hidden` beside visible text; `alt=""` on
decorative images; intentional `tabindex=-1` (programmatic focus, roving
widgets) and `aria-hidden` inert modal backgrounds without focusables;
redundant-but-harmless implicit roles (`low` — "no ARIA > bad ARIA" boundary:
redundant is a nit, a *wrong* role overriding native semantics blocks);
disabled controls are exempt from text-contrast minimums; native
`<dialog>/<details>/<progress>` need no ARIA replication.

Sources: WCAG 2.2 — https://www.w3.org/TR/WCAG22/ · WAI-ARIA APG, "no ARIA
is better than bad ARIA" — https://www.w3.org/WAI/ARIA/apg/practices/read-me-first/ ·
APG dialog pattern — https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ ·
axe-core rule descriptions — https://github.com/dequelabs/axe-core/blob/develop/doc/rule-descriptions.md

## UI — via the `ui-review` skill (main agent, not a subagent)

Run `ui-review` on the main agent (capture and vision, no vision subagent).
Include structure, breakpoints, copy/i18n length, formatting, media and
**every consumer** of shared components, not just the edited screen.

```
ui-review — commit: <sha>  intent: <what should look different or stay the same>
Views/routes and flows: <including shared consumers>  Out of scope: <…>
States: default | hover/focus | loading | empty | error | disabled | long-data/long-locale
Viewports: <supported widths incl. narrowest>  Theme/density/locale: <…>
Fixture: <seed/auth/deterministic content>  Mask: <dynamic bits>
Baseline: <design/spec/tokens | screenshots>
Focus questions: <layout/token drift? states? overflow? flow clarity?>
Return the ui-review findings table. Mark every requested capture OK, defect
or unverified; never omit one. Cite view × state × viewport, expected vs
found and screenshot path per defect.
```

Cite the [ui-review report contract](../../ui-review/references/findings-report.md),
don't restate it. Independently verify non-OKs at full resolution before the
fix round (downscaled full-page thumbnails can hide defects). Any `defect`
means UI `CHANGES REQUIRED`. Canonical `critical`/`high` block approval;
fix `medium` this round unless explicitly deferred; `low`/`info` are notes.
After fixes re-capture only affected views/states/viewports and consumers of
changed shared components/tokens. Diff old vs new.

Golden gate present (committed baselines dir / update switch in project docs)
→ load hidden `visual-goldens` by exact ID. A missing baseline, unexplained
drift, or a re-baseline without a listed reason is a finding (`critical`/`high`
per contract when it hides an unintended visual change).

Sources: NN/g severity ratings — https://www.nngroup.com/articles/how-to-rate-the-severity-of-usability-problems ·
Percy visual regression guide — https://percy.io/blog/visual--regression-testing ·
Playwright screenshots (consistent environment, masking) —
https://playwright.dev/docs/test-snapshots
