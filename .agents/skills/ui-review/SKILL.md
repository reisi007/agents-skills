---
name: UI Review
description: 'UI/UX review, improvement, screenshot requests or checking the visual state of an app (web or native): capture views × states, vision-analyze against a checklist (model is vision-capable), trace flows, verify verdicts, then let findings drive fixes. Not for functional tests or a live-site audit (web-audit).'
---

# UI Review — repeatable visual QA loop

Technology-neutral core loop:

1. **Capture** representative views × states × viewports with the project's harness.
2. **Vision analysis** — read the images yourself against a checklist.
3. **Findings report** — consolidate severities, source locations and screenshots.
4. **Fix & verify** — delegate targeted fixes, re-capture, diff old vs new.

The screenshot set is **intentionally separate from functional tests** (where the
stack allows): not a test, never asserts behavior, only *captures pixels* for a
human or you to judge. Nothing gates CI unless the project explicitly says so.
If the project declares a golden gate, the hidden `visual-goldens` skill
governs baselines, updates and gating; review captures remain separate.

> For a **full live-site audit** (SEO, image quality, performance, content) rather
> than an in-app visual pass, load the hidden `web-audit` skill by exact ID.

## Adapter selection

Capture mechanics are stack-specific: delegate to an **adapter** under
`references/adapters/`. Two ship:

- `references/adapters/playwright/harness.md` — web apps (dedicated screenshot
  config, route/state manifest, manifest-driven spec, sampled section captures).
- `references/adapters/rune/harness.md` — Rune / native Rust UIs (headless
  fixtures of the real production view with synthetic data, geometry assertions,
  supplementary live screenshot).

Pick one **from the consuming project's existing configuration** (`AGENTS.md`,
README, or existing UI-stack setting) or by **auto-detection**: Playwright config
or `package.json` → `playwright`; Rust `Cargo.toml` with a Rune harness script →
`rune`. If both or neither applies, ask the user.

macOS desktop app, tested without touching host windows/focus: use the hidden
`macos-vm-ui-testing` skill (headless Tart VM, on-demand lifecycle), not host capture.

**No new mandatory manifest parameter**: reuse the project's existing declaration.
The adapter selects which `harness.md` to read, not a config field. Follow it for
capture command, artifact layout, and what a failed capture means.

## Prereqs

- The app must run locally (dev server, binary, or deterministic fixtures).
- The project must have a capture harness for its stack; if it is missing,
  scaffold it as described in the selected adapter's `harness.md`.
- No vision plugin needed: the configured model reads images (see the
  `update-models` skill's hard requirement).

## Step 1 — Capture

Run the selected adapter's capture command from the project's root. A failed
capture means the harness (or app) is broken — fix it before moving on.

Long pages/large UIs need a review **budget**: readable, viewport-sized images
and sampled regions over one downscaled full-view capture. Playwright documents
its sampling policy; Rune uses fixed fixtures plus a live screenshot.

## Step 2 — Vision analysis

Read generated images from disk yourself — vision-capable, so no vision subagent.
Stay within **~10 images per read**; always split into batches:

1. **By state** first (e.g. `filled` then `empty`, or light then dark).
2. **By viewport** within each state, then by view/route if large.
3. Chunk alphabetically by name if still too large.

Per batch: run `references/ui-review-checklist.md` against every image; report
findings per image, referencing the file name.

**Hard calls.** Unsure finding — hairline border, faint contrast, inconsistent
gap, unreadable downscaled region — re-read with one concrete question ("is this
gap consistent across these three cards?"). Do not guess or pad the report with
low-confidence findings.

## Step 3 — UX flow review

A beautiful screen can contain a broken task — review the **whole user flow**,
not only the isolated view:

1. Inventory every task changing state or producing an artifact (create, edit,
   correct, delete, export, sign, mark paid, generate a receipt, …).
2. Trace each from entry point through frontend handler, API helper, route,
   controller and service/model to final stored state. Apply
   `references/ux-review-checklist.md`; fill one `references/ux-flow-template.md`
   per task.
3. Check defaults, derived values, validation, background side effects,
   idempotency, failure/recovery, accessibility, domain invariants.
4. Give every flow an **OK / IMPROVE / BLOCKER** verdict with cited evidence.
5. Have a **different agent independently verify** non-OK verdicts and at least
   one OK flow. Use `references/ux-review-prompt.md`; give the verifier the report
   path and source evidence, not a conclusion to rubber-stamp. Record agreements,
   disagreements and missed risks.

Pixel/vision analysis stays with the vision-capable main agent unless the project
explicitly permits a visual subagent; the second agent verifies behavior,
sequence and evidence. Unresolved disagreement needs reproduction or an owner
decision — never averaged into a pass.

## Step 4 — Findings report

Consolidate visual and flow findings in one report via `references/findings-report.md`
(columns `Id | Severity | Status | Owner | Ticket | File:Line | Screenshot |
Finding | Suggested fix`). Assign severity from the **canonical vocabulary**
(`ratchet-gates`, `references/vocabulary.md`); render criteria per level live in
`references/findings-report.md` — cite, do not restate. Include the independent UX
verification matrix and final recommendation. `critical`/`high` **block** an
`APPROVED` verdict for a view/flow.

## Step 5 — Fix & verify

Delegate fixes per the repo's `AGENTS.md` delegation rules (implementer +
separate verifier). After a change:

1. Re-capture **only affected views/states** via the adapter's filter (e.g.
   Playwright `--grep`, Rune fixture scene selector).
2. Compare **old vs new** images yourself; confirm resolved (or a NEW issue
   appeared) — re-read if the difference is too fine-grained to call confidently.
3. Re-run affected flow tests; verifier re-checks corrected paths. Re-verify the
   whole affected batch before closing the loop.
4. With a golden gate, re-baselining follows `visual-goldens` (inspect every
   changed image, list changed goldens in the PR).

## Adding views / states

Add one entry per view to the project's existing capture configuration (Playwright:
route/state manifest): view pattern, states to review, identifying metadata. Seeds
resolve real ids/credentials from project test data at runtime; the generic harness
picks it up, nothing else changes. If the backend enforces a login throttle, keep
login-bearing seeds cached per worker (see Playwright adapter).

## Reference files

- `references/ui-review-checklist.md` — the visual checklist applied to each batch.
- `references/ux-review-checklist.md` — the task/flow checklist (sequence,
  defaults, recovery, background effects, accessibility, invariants).
- `references/ux-flow-template.md` — one-flow analysis template with independent
  verification block.
- `references/ux-review-prompt.md` — copyable analyzer and independent verifier
  prompts plus handoff rules.
- `references/findings-report.md` — findings template + severity criteria.
- `references/adapters/playwright/harness.md` — Playwright capture harness.
- `references/adapters/playwright/templates/` — copyable Playwright starting points.
- `references/adapters/rune/harness.md` — Rune fixtures, geometry checks, live screenshot.
- Hidden `visual-goldens` skill (load by exact ID) — golden baselines, updates and gate when the project declares one.
