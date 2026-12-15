# Hex example — checked-in PNG goldens in production (example-only)

Worked example distilled from the Hex project (`/projects/hex`). Every
path, env var and number below is Hex-specific: substitute your own
project's equivalents. Read this before setting up a new gate or judging
a golden diff; the rules themselves live in `../SKILL.md`.

## Layout and naming (Hex)

- Baselines: `tests/golden/` — 253 PNGs, ~27 MB checked in.
- Naming: `<prefix><scene>-<light|dark>.png` (one file per scene ×
  theme; the prefix varies by area in Hex — `rune-` 157, `capture-` 60,
  `screenshot-` 24, `meeting-` 12 of 253).
- Fixture scenes: `SCENES` in `src/rune_ui/scenes.rs` — offscreen GPU
  renders of the real production views with fixture data, both themes.
- Comparison: `src/rune_ui/offscreen.rs` — channel tolerance 12 per
  channel, at most 0.2% of pixels may differ. A missing golden, a size
  change, or drift beyond tolerance writes an "actual" PNG next to the
  baseline and fails the test.
- Onboarding self-check: `scripts/check-onboarding.sh` runs the gate
  with the require-GPU switch set, so a GPU-less machine fails loudly
  instead of silently skipping.

## Env switches (Hex names — adopt the pattern, not the names)

| Switch | Effect |
|---|---|
| `HEX_UPDATE_GOLDENS=1` | Rewrite baselines locally instead of comparing |
| `HEX_GOLDEN_RENDERS` | Limits/selects which renders run locally |
| `HEX_REQUIRE_GPU=1` | Missing GPU = failure, not a silent skip (CI/onboarding) |

Update mode is a local developer action. It must never be set in CI:
CI compares against the committed baselines and fails on drift.

## Gating reality (Hex) — a weakness to decide consciously

Hex gates goldens on Linux only (`.github/workflows/check-linux.yml`),
and only in release channels / manual dispatch; PRs only compile-check.
So on a normal PR a visual change can merge without the pixel gate
running — the full gate fires later, on the release channel.

That is a real trade-off, not a defect to copy blindly: Linux CI is the
cheapest place to render, but a gate that does not run on the PR only
detects drift after merge. Decide consciously whether your gate runs on
every PR or on a release channel, and record the choice in `AGENTS.md`.
If PRs compile-only, say so — do not claim the gate protects PRs.

## Measured costs (Hex, since 2026-10-22)

- 253 PNGs / ~27 MB in `tests/golden/` — baseline storage and diff
  review cost grows with scene count; keep the matrix purposeful.
- 354 commits touched `tests/golden/` since 2026-10-22 at the time of
  writing (counting-method sensitive), including
  separate "refresh goldens" fixes — i.e. re-baseline drift pain is
  real: dependency, font or renderer changes churn baselines, and a
  refresh commit divorced from its causing change is hard to review.
  Hence the skill rule: baselines land with the change that caused
  them, grouped with a reason per group in the PR body.

## Two weaknesses not to copy

1. **Manual scene-list drift.** The golden scene list in Hex's tests is
   maintained by hand and can drift from `SCENES` in
   `src/rune_ui/scenes.rs` (duplicate-list weakness): a scene added to
   `SCENES` without a matching golden silently has no gate. Assert by
   test that the matrix and the golden list are equal — or that every
   uncovered scene is on an explicit exemption list a test checks — or
   generate the list from the single source; reviewer diligence alone
   is not the mechanism.
2. **Whole-window tolerance blind spot.** A 0.2%-of-pixels allowance
   over a whole window misses small but real changes (a 1px border
   shift, a clipped label). Hex compensates with separate geometry
   assertions; do the same — goldens gate gross drift, geometry/a11y
   tests gate precision.

## What Hex gets right (keep)

- Real production views rendered offscreen with fixture data — no
  screenshot-of-a-screenshot, no mock windows.
- Missing/size-changed/drifted golden writes an "actual" PNG and fails:
  the reviewer sees the diff artifact instead of a bare red test.
- `HEX_REQUIRE_GPU` in the onboarding check: the gate cannot pass
  vacuously on a machine without a renderer.
- Repo rule in `AGENTS.md`: any change to what the window draws updates
  goldens in the same PR, with verification described in
  `docs/design-system.md` (§Verification).
