---
name: Visual Goldens
description: 'TRIGGER when a GUI project should gate unintended visual changes with checked-in golden/baseline images, when creating/updating/reviewing golden baselines, or when a UI diff lacks its golden update. Hidden — load by exact ID.'
metadata:
  opencode/autoinvoke: false
---

# Visual Goldens — checked-in baselines that gate visual drift

A project with a deterministic render harness **may** declare a golden gate:
baseline PNGs checked into the repo, compared against fresh renders in CI.
Once declared in the project `AGENTS.md` it is a duty, not a suggestion —
an unintended visual change must fail the gate, and an intentional change
must re-baseline explicitly and visibly in the same PR. A baseline update
is a reviewable event, never an automatic side effect of a red build
(ratchet-gates philosophy).

## When to use / when not

- **Use:** deterministic fixture/offscreen renders of real production views
  with fixed data, size, fonts and environment — repeatable pixel-for-pixel
  (within a stated tolerance) on the declared platform.
- **Not:** live windows or one-off review captures — that stays `ui-review`
  (gitignored, non-gating, human-judged). Never promote a review capture
  into a baseline without the determinism below.
- Freeze or mask everything nondeterministic (animations, clocks, random
  data, scroll/caret blink) before capture; if it cannot be frozen or
  masked, it does not belong in a golden.

## Platform rule

**Linux is the default golden platform** — CI-cheapest and the Hex
precedent, even for mac-shipping apps. Choose macOS only when the project
is mac-specific or its existing harness/workflow is already mac-trimmed.
Record the chosen platform and the reason in the project `AGENTS.md` /
gates. Baselines are platform-stamped: never claim, compare, or re-baseline
across platforms — a golden generated on one platform gates only there.

## Resolve these values first

| Value | Resolve before running |
|---|---|
| Scene matrix | View × state × theme × viewport/size, fixed and enumerated here |
| Locale / data | Fixed locale; seeded fixture data, no live values |
| Fonts | Pinned font set/version available in the gate environment |
| Renderer environment | e.g. Lavapipe / `VK_ICD_FILENAMES` on GPU-less Linux |
| Tolerance | Per-channel limit + max % differing pixels (record the project's) |
| Update command | Local-only re-baseline switch (env var) + how it is invoked |
| Golden dir | Checked-in baseline directory and naming scheme |
| Gate job | CI job that compares; where it runs (PR vs release channel) |

## Procedure

1. **Capture deterministically** via the `ui-review` adapter for the stack
   (web: [`../ui-review/references/adapters/playwright/harness.md`](../ui-review/references/adapters/playwright/harness.md);
   Rune/native: [`../ui-review/references/adapters/rune/harness.md`](../ui-review/references/adapters/rune/harness.md)).
   This skill owns baselines, comparison and gating — the adapters own
   capture mechanics; do not duplicate them here.
2. **First baseline** is generated on the declared platform only. Inspect
   every image visually before committing it — a baseline enshrines
   whatever it captured, defect included.
3. **Compare with an explicit tolerance + pixel limit.** Starting point,
   not a law: per-channel ≤12, at most 0.2% of pixels differing (Hex
   defaults). Web/AA-heavy text may need looser values — record the
   project's chosen values in `AGENTS.md`.
4. **Fail loud, never auto-create.** Missing baseline, drift, or size
   change = failure plus the actual render written/uploaded for
   inspection; a missing baseline is never auto-created in CI.
5. **No silent skip in the gating job.** Provide an explicit
   require-GPU-style switch so a missing renderer fails the gate instead
   of passing vacuously; a local skip must be loud. The update-mode env
   var must never be set in CI.
6. **Re-baseline locally only.** Inspect **every** changed image, commit
   baselines with the change that caused them, and list changed goldens
   in the PR body with a reason per group — no whole-suite rubber-stamp
   update. A baseline change without a listed reason is a finding.
7. **Coverage:** every scene in the matrix has a golden or a named
   exemption (e.g. platform-only views). Assert by test that the matrix
   and the golden list are equal — or that every uncovered scene is on
   an explicit exemption list a test checks; reviewer diligence alone
   is not the mechanism (see the Hex example's manual-list weakness).
8. **Geometry/accessibility assertions remain.** Whole-window tolerance
   misses small changes (a moved border, a clipped label) — goldens
   complement, never replace, geometry and a11y checks.

## Pitfalls

- Rubber-stamp re-baseline after dependency/font bumps: group the diff,
  justify each group; a suite-wide refresh with no reason is the failure
  mode this gate exists to prevent.
- Font/renderer drift between machines: pin the environment; tolerance
  absorbs anti-aliasing only, not a different font or renderer.
- Committing `ui-review` captures as baselines (different purpose,
  layout and lifecycle).
- Updating baselines to silence a red gate without understanding the
  diff — understand first, re-baseline second, in that order.

## Reference

[`references/hex-example.md`](references/hex-example.md) — distilled Hex
worked example (paths, env switches, measured costs, weaknesses not to
copy). Read it when setting up a new gate, choosing tolerance values, or
judging whether a diff's golden update is honest. Substitute your own
project's paths and values; Hex names there are example-only.
