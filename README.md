# agents-skills

**Personal agent skills (OpenCode & co.) — portable via the Agent Skills spec.**

Central source for our portable skills, registered across projects via
`skills` in `~/.config/opencode/opencode.jsonc`. Project-specific skills stay local.

## Structure

```
agents-skills/
├── ratchet.config.jsonc     ← skill-budget ratchet rules
├── ratchet.baseline.json    ← machine-written ratchet baseline
├── .github/ISSUE_TEMPLATE/  ← open-work issue forms
├── .github/PULL_REQUEST_TEMPLATE.md  ← PR body: issue, verification, check
├── .agents/rules/            ← rule files; always-on only where inlined into an `AGENTS.md`
│   ├── build-verify.md       ← push flow: pull, implement, commit, review the range, push
│   └── working-rules.md      ← standing rules: no own slash commands; GitHub Issues are the tracker
├── .agents/commands/        ← versioned slash-command templates the agent copies into `~/.config/opencode/commands/`
├── .agents/plugins/         ← OpenCode plugins loaded straight from the repo via the global `plugins` array
│   ├── model-allowlist/     ← per-provider model policies (OpenAI whitelist + 272k caps) and family latest aliases; README
│   └── model-fallback/      ← quota/budget fallback chains (transparent when routable, session switch otherwise); README
├── scripts/                 ← skill and plugin budget counters
├── tests/                   ← per-skill and plugin tests
├── .agents/skills/          ← Agent Skills spec structure (portable for OpenCode, Claude Code, …)
│   ├── agent-config/        ← global setup: opencode.jsonc, MCP, skills registration
│   ├── build-verify/        ← push flow in detail: range review, amend, commit schema, triggered specialist reviews (security/architecture/performance/a11y/UI)
│   ├── project-setup/  ← new-project bootstrap: AGENTS.md, gates, skills marker, icon (/setup)
│   ├── docker-test-image/  ← E2E/CI test image: environment-only, browser version from the lockfile
│   ├── generated-docs/      ← documentation generated from a source of truth, checked for drift
│   ├── ghcr-visibility/  ← Container package visibility and pull authorisation: private-package pull failure, too-late login, PATCH-404 trap, fork PRs
│   ├── github-ci-filters/   ← GitHub Actions `paths-ignore`: docs-only commits skip the pipeline
│   ├── github-deploy/      ← hidden: serial GREEN CI → GHCR image build → deploy-agent rollout via OIDC (stack name, allowlist, 403/409 codes)
│   ├── laravel/             ← Laravel PHP backend conventions (11+, PHP 8.4+, JWT cookie, PHPUnit, Pint)
│   ├── macos-launcher/      ← hidden: CLI/TUI tool in Spotlight/Launchpad via a minimal ~/Applications/<Name>.app
│   ├── macos-vm-ui-testing/ ← hidden: headless Tart VM + AX driver for testing any macOS .app UI without touching the host
│   ├── rancher-desktop/     ← hidden: on-demand local Docker via Rancher Desktop/Lima (start only for the task, stop only what you started)
│   ├── update-models/       ← live registry (opencode models, reload) + UPDATE/KEEP against the ocgo/cc price trackers
│   ├── node-deps/           ← pnpm dependency policy: no pins, ranges + lockfile
│   ├── permissions/         ← security policy: username isolation, secrets, macOS privacy, .env
│   ├── playwright-demo-video/  ← hidden: promo clips from Playwright walkthroughs, isolated from QA suites
│   ├── playwright-parallel/  ← Playwright E2E parallel instead of serial: named locks, workers, shards
│   ├── project-gates/       ← rollout of the canonical agent-rule gates into a project (fragment, baseline, hook, CI)
│   ├── react-i18n/          ← German React+Vite UI with Lingui; extract/compile gate
│   ├── ratchet-gates/       ← quality gates as ratchets: baselines that only move one way, fast/slow tiers, docs generated from data
│   ├── repo-plugins/        ← hidden: repo-loaded plugin install/config/verification incl. capped aliases and fallback chains
│   ├── security-review/     ← commissioned security review: enumerate surfaces, prove findings, close all in waves; also auto-triggered diff-scoped from build-verify Step 4
│   ├── skills-marker/  ← skills state per project (AGENTS.skills.md): which commit checked, which skills applied
│   ├── tailscale-serve/     ← expose local dev server to the tailnet via `tailscale serve`
│   ├── ui-review/           ← Playwright screenshot loop + vision analysis
│   ├── visual-goldens/      ← hidden: checked-in golden baselines as a CI gate for GUI projects (load by exact ID)
│   ├── web-audit/           ← full live-site audit (SEO, images, performance) → self-contained archive
│   └── web-mcp/             ← hidden: expose a web app as a remote MCP server: secret-URL tokens, scope/expiry/IP UI, JSON-RPC tools/call, companion CLI, draft-only boundary, parity/role tests
```

Rules reach a session through `AGENTS.md` inlining — the global config carries
no `instructions` key.

[OpenCode V2](https://opencode.ai/docs/skills/) advertises only the ID, name
and description of visible skills, not their bodies. Hidden skills
(`metadata.opencode/autoinvoke: false`, e.g. `agent-config`) still load by
exact ID. A call adds the body without frontmatter, the base path and a sample
of file **names**, not their contents. Keep triggers in descriptions and
explicit read instructions at each branch that needs a reference. Measure
startup text separately from the body and references used on a given path.

## CI — the skill budget (ratchet)

Ratchet enforces three ceilings on advertised skills: count (2), total delivered
description characters (688), and longest description (403). These are
proxies, not token counts; they exclude names, IDs, markup and bodies. The same binary
runs the canonical agent rules in every project (`project-gates`). Hidden skills
(`opencode/autoinvoke: false`) are excluded. Install the binary from the
ratchet-cli releases, run `ratchet check` locally and `ratchet report
--format md` for the table. `ratchet baseline update` pays a ceiling down;
deliberate growth uses
`ratchet baseline raise --rule <id> --value <n> --reason "<why>"`; a rule raised
on purpose is pinned with `"baseline": "fixed"` so the next green check cannot
tighten it back. The `ratchet.baseline.json` file is machine-written. The check runs on every PR;
the ruleset also requires the branch to be up to date before the squash merge.

## Installation / registration (once per machine)

```sh
git clone git@github.com:reisi007/agents-skills.git ~/dev/agents-skills

# ~/.config/opencode/opencode.jsonc
"skills": ["/Users/<user>/dev/agents-skills/.agents/skills"],
```

The own slash commands are versioned as templates under `.agents/commands/`; the
**agent** copies their contents into `~/.config/opencode/commands/` — a manual
copy, no symlink (skill `agent-config` §1/§5). A `git pull` that adds, changes or
removes `.agents/commands/*` means the agent refreshes the machine copies (§8).

Afterwards available in **every** OpenCode session. Details:
see skill `agent-config`.

## Adding skills

```sh
# New skill
mkdir -p .agents/skills/<id>/
# SKILL.md with frontmatter (name + description), kebab-case ID = folder name
git add .agents/skills/<id>/
git show --stat
git commit -m "feat(skill): <id>" -- .agents/skills/<id>/
git push
```

No config change needed — the directory is already registered.

Skill docs stay model-agnostic: concrete model IDs belong only in clearly
labelled example blocks inside skills, never in prose or rule files (decision
2026-12-07). Configuration and plugin docs may name the configured models.

A new **hidden** skill costs nothing and needs no baseline move. A new
**advertised** skill changes `advertised-skills` and both character budgets, so
it needs a deliberate `ratchet baseline raise` with a reason in the same commit.

Adding a **command** instead: create the template in `.agents/commands/<name>.md`
(frontmatter `description`, body loads the skill by exact ID, `$ARGUMENTS` at the
end), commit and push — then the **agent** copies it into
`~/.config/opencode/commands/` (§8 drift check). Only on explicit request
(user rule 2026-10-17).

For a rule that should hold in **every** session (not only on a trigger): keep the
file in `.agents/rules/` and inline its duty (short form) into an `AGENTS.md` (global or
project) — no config key delivers rule text. The one documented exception is a pointer
line in the global `AGENTS.md` that sends the agent to read the file (pointer-led
retrieval, `agent-config` §2a). Details in skill `agent-config`.

## Ownership rules

| Skills | Location |
|---|---|
| Own skills | **here** (`agents-skills/.agents/skills/`) |
| Rule files (always-on source) | **here** (`agents-skills/.agents/rules/`) |
| Own slash commands (source templates) | **here** (`agents-skills/.agents/commands/`) — the agent copies them into `~/.config/opencode/commands/` |
| Official/third-party packs (daisyui, find-skills, stripe-*) | where the installer puts them |
| Project-specific skills (nx-*, blog-beitrag, testimonial) | in the respective project |

## Repo decisions (rationale & history)

Why the rules in `AGENTS.md` read the way they do — kept out of that file on purpose.

- **Separate Conventional Commits; amend only unpushed.** Pushed commits are
  history: an amend changes the SHA, and other projects record these SHAs as their
  `skills-marker` range — a rewrite silently breaks their cursor.
- **Token discipline is a target, not a wall.** Files here land in a model's
  context, so size is measured with `wc -l`. Going over is allowed when the content
  carries it and the overflow is named and moved to `references/`.
- **After-pull setup drift check** exists because the repo is the source of truth
  and the machine is a copy that rots. The failure it catches: a rule file whose
  changed *duty* was not re-inlined into an `AGENTS.md` (no config key delivers
  rule text, so it delivers nothing) and a new skill that does not resolve.
- **Skills, docs and helper scripts.** Small versioned helper scripts and
  templates belong to their skill (`.agents/skills/<id>/scripts/`, `templates/`);
  this is still not an application-code repository.
- **Ratchet owns the skill-budget baseline and direction; the script counts.**
  The old script held both counting and baseline handling.
- **GitHub Issues are the only open-work list.** A PR closes an issue; a file
  cannot.
- **PRs and the required check.** `budget` is required, squash-merging keeps
  `main` linear, and direct pushes are not allowed. This repository is
  user-owned, and GitHub offers no merge queue there: the ruleset's strict
  up-to-date check is the substitute. `ratchet-cli` is an organization repo and
  uses the queue.
- **Severity labels follow the `ratchet-gates` vocabulary:** critical, high,
  medium, low, info.

## Related

- `macos-launcher` — CLI/TUI tool in Spotlight/Launchpad via a minimal app bundle (hidden — load by exact ID)
- `web-mcp` — expose a web app as a remote MCP server with self-service secret URLs, config UI, companion CLI, parity/role tests and draft-only boundaries (hidden — load by exact ID)
- `project-setup` — new-project setup incl. gates, skills marker and project icon (hidden — load by exact ID; `/setup` command)
- `agent-config` — global agent configuration (single source of truth) (hidden — load by exact ID)

## License

Private — personal skills, not intended for sharing.
