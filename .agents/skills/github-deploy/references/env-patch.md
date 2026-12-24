# Env-variable patching (non-secret keys)

Read this when a rollout needs to change a **non-secret** variable in
`/opt/stacks/<stack>/.env` (for example `SPACES_WORKSPACES` to enable a
`frame_ancestors` allowlist). The deploy path itself never writes `.env`;
patching is a separate, auditable operation.

## Auth reality (verified 2026-12-24)

| Endpoint | Auth | From GitHub Actions OIDC (`audience=deploy-vps`) |
|---|---|---|
| `POST /v1/deploy` | deploy-agent OIDC verification | works (`204` on success) |
| `PUT/PATCH /v1/env/<stack>` | Authentik Outpost (human admin browser session) | **302** to Authentik authorize |

Do **not** build a GitHub Actions workflow that assumes the deploy OIDC token
can call `/v1/env/<stack>`: a probe with a freshly minted Actions OIDC Bearer
token returned HTTP 302 for both `PATCH` and `PUT` (run `51608524249` in
`all-the-rest/spaces`). An OIDC-capable env endpoint is a separate owner
security decision: it must keep the same OIDC repo-claim → stack/allowlist/
marker authorization as `/v1/deploy` rather than merely weakening Outpost.

## Option 1 — atomic host patcher (preferred)

Projects may ship a scope-limited patcher executed by an agent/operator with
host access. Reference implementation:
`all-the-rest/spaces` → `scripts/patch-env.sh` (with `scripts/patch-env.test.sh`):

Run from a checkout of `all-the-rest/spaces` on the host:

```sh
sudo bash scripts/patch-env.sh SPACES_WORKSPACES "$JSON" \
  --stack-dir /opt/stacks/all-the-rest_spaces
```

Contract and invariants:

- Allowlist only non-secret keys (`SPACES_WORKSPACES`, `SPACES_ADMIN_HOSTS`);
  reject OIDC secrets, bootstrap emails and every other key. Never pass secret
  values through CLI arguments, workflow inputs or logs; never print values,
  only variable names.
- Validate before writing: `SPACES_WORKSPACES` is a strict JSON array of
  workspace objects with required host fields and optional exact-origin
  `frame_ancestors` (`https://host[:port]` or bracketed IPv6; no `*`, path,
  query, whitespace, `;`, `"`, `,` or trailing `:` — matching the Go config
  validator). Invalid input leaves `.env` untouched (fail closed).
- Preconditions: `.env` is a regular file (no symlink), mode `0600`, owned by
  the caller (`root:root` on the host); `.deploy-repository` exists and matches
  the repository (`all-the-rest/spaces`). `umask 077`.
- Atomic replace via a `0600` temp file in the same directory plus a
  timestamped `.env.patch-backup.<stamp>` (`0600`); every other line,
  including secrets, stays byte-for-byte identical.
- Unless `--no-restart`: `docker compose -p <stack> -f <stack>/compose.yaml
  up -d --wait`, then verify
  `curl -fsS -H 'Host: spaces.all-the.rest' http://127.0.0.1:8080/readyz`
  returns `ready` (override the Host with `SPACES_HEALTHCHECK_HOST`).
- Rollback: restore the printed backup over `.env` (`cp <backup> .env`) and
  repeat the compose `up -d --wait`.

## Option 2 — human-admin Env-Admin API

With an authenticated browser session behind Authentik Outpost, call
`PUT /v1/env/<stack>` on `https://deploy.reisinger.pictures` and check the
response status and error body. Verify the endpoint's payload shape on the host
before scripting it; do not invent a body schema. Never print secret values;
verify interpolation by variable **NAME only** (`docker compose ... config
--images` prints only resolved image references).

## Verify and failure codes

- `302` on `/v1/env/<stack>` = Outpost authentication required (expected for
  unauthenticated and Actions-OIDC requests).
- `409 env_missing` / `env_unsafe` / `env_insecure` / `stack_conflict` = see
  the failure table in `SKILL.md`.
- After patching a `frame_ancestors` allowlist, check headers on the affected
  origins: publish emits CSP `frame-ancestors <exact origins>` with no
  `X-Frame-Options`; admin, API, MCP and share keep `X-Frame-Options: DENY`
  and `frame-ancestors 'none'`. A custom edge snippet re-adding
  `X-Frame-Options: DENY` on publish hosts breaks embedding (fail closed).
