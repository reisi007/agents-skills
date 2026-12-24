---
name: GitHub Deploy
description: 'TRIGGER when setting up or repairing a GitHub-driven deployment for a project: GitHub Actions builds public GHCR images, and a host deploy-agent rolls the stack out via OIDC. MANDATORY SERIAL ORDER — wait for GREEN CI first, THEN build/publish the image, THEN deploy that exact image tag; never build on red CI and never deploy before CI and the image build have succeeded (no push-triggered deploy racing them). Covers `<owner>_<repo>` stack name, host allowlist, compose-path selection, build-free compose files, `.env`, and 403/409 failure codes. Hidden — load by exact ID.'
metadata:
  opencode/autoinvoke: false
---

# GitHub Deploy — public images from Actions, rollout by a deploy-agent

**Scope:** end-to-end setup for a new project. Package visibility and pull auth:
`ghcr-visibility`. Test images: `docker-test-image`. Not restated here.

## Mandatory serial order — GREEN CI → IMAGE BUILD → DEPLOY

This order is **non-negotiable**, even if it makes rollouts slower:

1. **Wait for green CI on the exact commit.** Every test, lint, typecheck and
   agent-rule gate must be green *before* any image build starts. Trigger the
   image workflow from `workflow_run` on the CI workflow (`conclusion ==
   'success'`, `event == 'push'`, `head_branch == 'main'`) and check out
   `github.event.workflow_run.head_sha` — never a push-triggered image build,
   and never a build whose `needs` omits a CI workflow that runs separately.
2. **Wait for the image build to finish publishing.** Build from that exact
   CI-green commit and push an immutable tag (`sha-<short>` / `<sha>`).
   `latest` may be *published* only on green CI, but is never the automatic
   deploy tag. No deploy may start while the build is still running or has
   failed, and no tag may be deployed that has not been published.
3. **Only then deploy the exact published tag.** Trigger the deploy from
   `workflow_run` on the completed *image* workflow (`conclusion ==
   'success'`), pass that exact `image_tag` in the OIDC POST body. If `main`
   has advanced in the meantime, **abort/skip that deploy** and wait for the
   newer commit's own green CI → image → deploy chain — never substitute a
   different tag. Keep `workflow_dispatch` with an explicit `image_tag` for
   deliberate rollbacks.

**Second-hop trap:** a `workflow_run` run executes on the default branch and
`github.event.workflow_run.head_sha` is the default-branch tip at run creation,
not the SHA an upstream CI run tested. When CI and image build are separate
workflows, **never derive the deploy tag from the second hop's `head_sha`**:
carry the exact published tag in the image workflow's `run-name`
(`images:<tag>`) and read `github.event.workflow_run.display_title` in the
auto-deploy trigger (portal pattern), or dispatch deploy directly from the
image workflow with the tag computed there. Check `main` against the SHA
embedded in that tag.

**OIDC event restriction:** the deploy-agent hard-forbids
`event_name=workflow_run` (`403 event_not_allowed`) as defense-in-depth. The
workflow that mints the deploy OIDC token must therefore run on
`workflow_dispatch` (or `push`), never on `workflow_run`: the CI/image
`workflow_run` workflow dispatches a separate `deploy.yml` via
`gh workflow run deploy.yml`, and only that `workflow_dispatch` run POSTs to
`/v1/deploy` (portal pattern).

A push-triggered `deploy.yml` racing CI or the build is **a defect**: it rolls
out untested code or a missing image (Watchtower catching up later does not
make that safe). For a compose-only stack with no own image (e.g. Caddy),
deploy still waits for green CI plus validation; only step 2 is N/A.

## The chain

- Build once in Actions **only after CI is green**, deploy the published
  artifact: the host **pulls**, it never builds.
- GitHub Actions builds and pushes every service image to GHCR. A deploy job then
  mints a short-lived OIDC token (audience `deploy-vps`) and POSTs
  `{stack, image_tag}` to the deploy-agent `/v1/deploy`. No SSH key, no long-lived
  secret.
- The agent derives the stack from the repository claim: `<owner>_<repo>`,
  lowercase, dots in the repo name as `-` (`a/b.c` → `a_b-c`; the stack must be a
  Compose project name). The body `stack` must equal it exactly; two entries
  that normalize to one stack are rejected when the allowlist loads.
- The agent fetches `main` into its mirror
  (`git fetch --prune origin +refs/heads/main:refs/heads/main`), requires the OIDC
  commit to be on `main`, reads the compose file via `git show <sha>:<path>` (no
  checkout) and writes it atomically to `/opt/stacks/<stack>/compose.yaml` (old
  file backed up). Then `docker compose -p <stack> pull` and `up -d --wait` run in
  that directory.
- `DEPLOY_IMAGE_TAG` is always set by the agent from the request (or `latest`),
  never inherited from its own environment. For an image-bearing stack the
  request **must** carry an exact, already-published `image_tag` — omitting it
  (implicit `latest`) would allow rolling out a stale tag while the current
  build is still in flight. Empty/`latest` is only for compose-only stacks with
  no own image (e.g. Caddy) or an explicit human-approved rollback.
- `.env` is never written by the deploy path; docker compose reads
  `/opt/stacks/<stack>/.env` natively for interpolation. Patching non-secret
  env variables is a separate supported operation: `references/env-patch.md`.
- The deploy path must be **build-free**: every service resolves to a publicly
  reachable image. Own images
  `ghcr.io/<owner>/<repo>/<service>:${DEPLOY_IMAGE_TAG:-latest}` (compose
  fallback only; automatic deploys must still pass the exact tag); third parties
  digest-pinned (`image: alpine:3@sha256:…`). A `build:` key in the deployed
  compose (or in an overlay it depends on) is a defect to rework.

## Repository side

- Keep dev and prod compose apart. Dev: a name outside the detection set (e.g.
  `compose.dev.yaml`), may build locally, internal networks. Prod:
  `deploy/compose.yaml`, GHCR images, external edge network (e.g.
  `edge: {external: true, name: webnet}`). Only the prod file is the deploy target.
- Release workflow: a matrix over **every** service, pushing
  `ghcr.io/<owner>/<repo>/<service>:<tag>`. The tag must exist for every service
  the prod compose references, else `docker compose pull` fails on the first
  missing image.
- Packages must be publicly pullable (our policy; the host pulls anonymously
  unless a registry login is mounted). On `unauthorized`/404 load
  `ghcr-visibility`.
- Deploy workflow shape (verified in `all-the-rest/openchat`
  `.github/workflows/deploy.yml`; that file still sends the bare name `openchat`
  — the bug — the body must carry `<owner>_<repo>`):
  - `permissions: id-token: write` + `contents: read`; concurrency per repo.
  - Guard:
    `if: github.repository == '<owner>/<repo>' && vars.DEPLOY_URL != '' && github.ref == 'refs/heads/main'`.
  - Token:
    `curl -sS -f -H "Authorization: bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=deploy-vps" | jq -er .value`,
    then `::add-mask::`.
  - Require a **non-empty** `image_tag` for image-bearing stacks and validate
    it with a negated glob against the Docker tag grammar (a newline would
    inject YAML). Never fall back to `latest` on an automatic deploy.
  - Body:
    `jq -n --arg stack <owner>_<repo> --arg tag "$TAG" '{stack:$stack} + (if $tag=="" then {} else {image_tag:$tag} end)'` —
    only omit `image_tag` for compose-only stacks with no own image (Caddy) or
    an explicit human-approved rollback.
  - POST **without retry** (an aborted request may already have deployed),
    `--max-time 600`, require `204`.
  - `environment: production` with Required Reviewers for repos that pull
    foreign images or compose files: the agent does not enforce it, but the
    threat model requires the human approval gate.

## Host side (owner only)

- Allowlist `/etc/deploy-agent/allowed.repos`:
  `<owner>/<repo> [compose-path] [env-required]`, one entry per line. `owner/*`
  wildcard allowed; an exact entry wins. The stack name never appears there.
- Follow the repo convention: keep exactly one deployable file in the candidate
  set. If a dev compose exists, rename it (e.g. `compose.dev.yaml`) so detection
  finds `deploy/compose.yaml`. Detection order, first hit wins: `compose.yaml`,
  `compose.yml`, `docker-compose.yaml`, `docker-compose.yml`, then the same four
  under `deploy/` — a root dev file otherwise shadows the prod file.
- Pin the compose path only as an exception (a repo that cannot rename its dev
  file): `<owner>/<repo> <path>`. Never on an `owner/*` line (it would apply to
  every repo of the owner). The request body is `{stack, image_tag}` only.
- A pinned path needs an existing mirror `/srv/deploy-agent/mirrors/<stack>`:
  auto-clone happens only without a compose path, otherwise `409 mirror_missing`.
- `env-required` makes a missing `.env` fail early (`409 env_missing`) instead of
  interpolating silently. `.env` must be a regular file (no symlink →
  `env_unsafe`), not group/world-writable (`env_insecure`), ideally `root:root`
  `0600`.
- Restart the agent after allowlist edits (a single-file mount keeps the old
  inode). Image and allowlist grammar must match (legacy stack-field lines are
  rejected at startup, fail closed).
- Create `.env` before the first deploy (on the host, or via the human admin path
  `PUT /v1/env/<stack>`). Check every interpolated variable by NAME only, never
  print values.
- The external edge network, bind-mount/disk paths and host directories the
  compose references must already exist; the agent creates nothing but the stack
  dir.
- One stack directory and one `.env` per project. A legacy manual stack dir
  drifts: disable it (old manual stacks often still contain `build:` and would
  build on `up`).
- Ownership marker: the agent writes `/opt/stacks/<stack>/.deploy-repository`
  (the repository) on the first deploy and never overwrites it. A stack dir that
  already has files but no marker is a conflict (`409 stack_conflict`, no
  auto-adopt), and so is a deploy or Env-Admin call whose marker names another
  repository. After creating a stack dir by hand (migration, `.env` before the
  first deploy) set it yourself:
  `printf '%s\n' '<owner>/<repo>' > /opt/stacks/<stack>/.deploy-repository`.

## Failure table

| Symptom | Cause | Fix |
|---|---|---|
| 403 `stack_not_allowed` | body stack ≠ `<owner>_<repo>` | fix the workflow argument |
| 403 `repository_not_allowed` | no allowlist entry | add the allowlist line |
| 403 `ref_not_allowed` / `workflow_not_allowed` / `event_not_allowed` | deploy only from main / expected workflow/event | use the documented trigger |
| 409 `unknown_sha` / `sha_not_on_main` | commit not on main or stale mirror | deploy a main commit |
| 409 `compose_missing` | no candidate path | add/rename so a candidate exists (or pin the path) |
| 409 `env_missing` | `.env` missing under `env-required` | create `.env` first |
| 409 `env_unsafe` / `env_insecure` | symlink or group/world-writable | regular file, `root:root 0600` |
| 409 `busy` / `volume_conflict` | parallel deploy / volume name collision | wait / check volume names |
| 409 `stack_conflict` | stack dir owned by another repo, non-empty without marker, or Env-Admin marker mismatch | set/fix `/opt/stacks/<stack>/.deploy-repository` (owner only) |
| 409 `mirror_missing` / `mirror_mismatch` / `fetch_failed` | no mirror for a pinned path, wrong origin or failed fetch | create/verify the mirror, check its origin |
| 409 `compose_override_present` / `unsafe_compose_target` | override file or unsafe target in the stack dir | remove it / fix the target |
| 403 `self_deploy_denied` | target dir is the agent itself | deploy another stack |
| 400 `invalid_stack` / 429 `rate_limited` | name not derivable (empty segment, more than two segments) / too many deploys | valid repo name / wait |
| pull `unauthorized` or manifest unknown | private package or missing tag | `ghcr-visibility` / push the tag |
| deploy `204` but app 502 | dead upstream or wrong network | check Caddy/edge |
| deployed version untested / old image still live | push-triggered deploy raced CI or the image build | rework to serial CI → image → deploy (`workflow_run` gates + explicit tag) |
| wrong compose deployed | root dev compose detected | rename the dev compose (or pin the prod path) |

## Verify

- Chain is serial: `workflow_run` CI success → image publish → `workflow_run`
  image success → deploy with exact `image_tag`; no `push` deploy trigger and
  no CI check missing from the image workflow's gate.
- Anonymous pull (200 = public):
```sh
tok=$(curl -fsS "https://ghcr.io/token?service=ghcr.io&scope=repository:<owner>/<repo>/<svc>:pull" | jq -r .token)
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $tok" \
  -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json" \
  "https://ghcr.io/v2/<owner>/<repo>/<svc>/manifests/<tag>"
```
- Agent log: `docker logs deploy-agent | grep <stack>` → `"status":204`.
- `/opt/stacks/<stack>/compose.yaml` equals the prod compose at the deployed sha.
- App: `curl -fsS https://<origin>/healthz`, version vs `VERSION`.
- Rollback: redeploy the previous image tag **and** restore the agent's compose
  backup in the stack dir. The API has no sha selector, so if the compose changed,
  revert its commit and deploy again.

## Pitfalls (from a verified incident)

- Bare project name as stack → `403 stack_not_allowed` although `owner/*` already
  allowed the repo.
- Fixing only the name → the agent would deploy the root dev compose (detection
  order).
- Overlay compose files that still contain `build:` (e.g. `compose.hans.yaml`) are
  not deployable alone.
- Two stack dirs with two `.env` files drift; docs naming a stale origin mislead;
  leftover admin passwords stay in `.env`.
