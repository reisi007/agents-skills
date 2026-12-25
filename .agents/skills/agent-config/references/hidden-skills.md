# Hidden skills — full trigger table (§7)

> Load when: looking up a situational skill by trigger, or checking which
> skills are hidden (`metadata.opencode/autoinvoke: false`). Load by exact ID via `/skills`,
> `@<id>`, or the `skill` tool.

26 situational skills carry `metadata.opencode/autoinvoke: false`: they are
**not** in the model's advertised list, but stay registered and load by exact
ID. They are no longer exposed as `/<id>` slash commands by the skill system
(§1) — the repo's own command templates (`update-models`, `security-review`,
`setup`) are separate files and stay.

| ID | Trigger (one line) |
|---|---|
| `docker-test-image` | E2E/CI test image bakes the environment only; browser version from the lockfile |
| `generated-docs` | documentation generated from a source of truth and checked for drift |
| `ghcr-visibility` | job-level `container:` pull fails `unauthorized` / job dies exit 125 / package visibility |
| `github-deploy` | GitHub-driven deploy: MANDATORY serial GREEN CI → image build/publish → deploy exact tag via OIDC; stack name, allowlist, compose-path selection, 403/409 codes |
| `laravel` | Laravel PHP backend conventions (11+, PHP 8.4+, JWT cookie, PHPUnit, Pint) |
| `macos-launcher` | CLI/TUI tool in Spotlight/Launchpad via a minimal `~/Applications/<Name>.app` |
| `macos-vm-ui-testing` | macOS desktop app launched, inspected, controlled or tested via screenshots/Accessibility in an isolated Tart VM without touching host windows or focus; configuring/debugging that Tart VM setup |
| `rancher-desktop` | task on this Mac needs local Docker containers via Rancher Desktop/Lima, lifecycle (start, use, stop) managed on demand; not CI/E2E image baking or Kubernetes administration beyond local container use |
| `node-deps` | pnpm dependency policy: no pins, ranges + lockfile |
| `playwright-demo-video` | hidden: promo clips from Playwright walkthroughs, isolated from the QA suites |
| `playwright-parallel` | Playwright E2E parallelism: named locks, workers, shards instead of serial |
| `project-gates` | rollout of the canonical agent-rule gates into a project (fragment, baseline, hook, CI) |
| `react-i18n` | German React+Vite UI with Lingui; extract/compile gate |
| `ratchet-gates` | quality gates as ratchets: monotonic baselines, fast/slow check tiers, docs generated from data |
| `security-review` | commissioned security review: enumerate surfaces, prove findings, close all in waves; also auto-triggered diff-scoped from build-verify Step 4 |
| `skills-marker` | per-project skills cursor `AGENTS.skills.md` (which commit was checked) |
| `tailscale-serve` | expose a local dev server on the tailnet via `tailscale serve` |
| `visual-goldens` | GUI project should gate unintended visual changes with checked-in golden/baseline images; creating/updating/reviewing golden baselines; a UI diff lacking its golden update |
| `web-audit` | full live-site audit (SEO, images, performance) → self-contained archive |
| `web-mcp` | expose a web app as a remote MCP server: secret-URL tokens, scope/expiry/IP config UI, companion CLI, JSON-RPC tools/list + tools/call, draft-only restrictions, completeness/parity/role tests |
| `project-setup` | new-project setup: conventions, gates, skills marker, conditional icon; entered via `/setup` |
| `permissions` | OpenCode permission policy: username isolation, secrets, `.env`, external_directory |
| `update-models` | stale model list, the models refresh/reload command, reviewing or updating the configured models, a model ID about to be written into `opencode.jsonc` (twin + capability gate) |
| `github-ci-filters` | GitHub Actions `paths`/`paths-ignore` filters; docs-only commits triggering CI; a PR stuck on a pending check (branch-protection trap) |
| `agent-config` | global OpenCode config: `opencode.jsonc`, MCP servers, `skills` array |
| `repo-plugins` | installing, configuring, updating and verifying repo-loaded OpenCode plugins, including family aliases, capped model aliases and quota fallback chains |
