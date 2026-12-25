---
name: Web MCP
description: 'TRIGGER when exposing an existing web app/API to AI clients as a remote MCP server (ChatGPT/Claude custom connectors) or building/reviewing its secret-URL tokens, self-service config UI, companion CLI, stateless JSON-RPC tools/list + tools/call, audit, draft-only restrictions, completeness/parity tests or file transport. Hidden — load by exact ID.'
metadata:
  opencode/autoinvoke: false
---

# Web MCP — expose your own web app as a remote MCP server

**Scope:** an owner-managed remote MCP server ("Web-MCP") that lets users
connect ChatGPT, Claude or another web/desktop MCP client—and a companion CLI—to
an existing web app. Not consuming MCP servers (`agent-config` §3), not a
server-to-server API. Core rule: **the MCP layer is a separately authenticated,
permission-filtered facade over existing application routes.** It adds protocol,
credentials, scope filtering and audit; it never reimplements business logic,
validation, authorization or tenant isolation. A Web-MCP feature is complete
only when config UI, MCP endpoint, companion CLI and completeness/restriction
tests agree. Reference implementation/examples:
[`references/portal-example.md`](references/portal-example.md),
[`references/cli-and-parity.md`](references/cli-and-parity.md).

## 1. One infrastructure, three surfaces

```
Config UI ────── interactive browser session ──┐
CLI ──────────── runtime MCP URL + admin human ─┼─ same token/permission store
MCP client ───── MCP URL or Bearer ────────────┘
          ▼  one MCP/API implementation (same guard, registry, dispatcher,
             audit, tenant resolution — never a CLI-only shortcut)
          ▼
Existing app routes (same validation, role gates, tenant middleware)
```

UI/CLI manage the **same** token records and server operations; there is no
second permission system. A CLI uses the MCP endpoint or shared dispatcher/API,
never the database or core business logic directly for MCP-scoped operations.

## 2. Protocol endpoint

- **One POST-only JSON-RPC endpoint** for standard MCP methods `initialize`,
  `notifications/initialized`, `tools/list`, `tools/call`. Requests get one JSON
  object response (`application/json`); notifications get HTTP 202 empty. No
  GET, SSE or server-initiated stream required; avoid server-side session state
  so restarts/multiple instances stay safe. Secret as path segment or
  `Authorization: Bearer <secret>`, never a query parameter. Browser cookies
  never authenticate the MCP route: use a dedicated credential guard.
- Capabilities: `tools` only, `listChanged: false`; no prompts, resources or
  elicitation. Schemas: `inputSchema.type = "object"`, `properties` always an
  object (`{}` not `[]`), `additionalProperties: false`; required-any groups as
  `anyOf`/`allOf`. Every tool declares explicit `readOnlyHint`,
  `destructiveHint`, `openWorldHint`.
- Separate protocol from tool errors: malformed JSON-RPC/unknown or non-scoped
  tool → JSON-RPC `error` (`-32601` unknown/not allowed, `-32602` invalid args);
  a valid call whose handler fails → normal `tools/call` result with
  `isError: true`, never HTTP 500.
- Optional compatibility extensions (portal-style dual eras
  `2025-11-25`/`2026-07-28`, `server/discover`, header agreement,
  `resultType`/`ttlMs`/private cache fields) are **not universal MCP
  requirements**; implement as in `references/portal-example.md` if needed.
  Cache only `initialize`/`tools/list` (and discover) privately; never
  `tools/call`.

## 3. Registry and dispatcher

- **One static registry is the source of truth:** `permission ID → [tool
  definition]` with name, capability, description, typed schema, required/
  required-any fields, annotations and a handler mapping to an **existing app
  route** (verb, URI, route/query/body fields, server-fixed fields). `tools/list`
  and `tools/call` read the same registry.
- Handlers re-enter normal route processing with the token owner pinned as the
  acting user, carrying inbound host/referer/trusted client IP so tenant/brand
  middleware resolves identically. Never forward the MCP secret. Restore the
  outer request and forget pinned guards in `finally` — long-lived workers and
  reused test apps otherwise leak the previous caller.
- On every `tools/call`, check in fixed order: token usable (revoked/expired/
  owner active), tool exists, permission in token scopes, permission in the
  **live** role ceiling, capability allowed, tenant ownership of resources.
  Validate arguments last, then invoke. Deny by default; filtered `tools/list`
  is presentation, never enforcement.

## 4. Credentials, permissions and audit

- Stable permission IDs are operation groups (e.g. `invoice.read`), not tool
  names. Recompute the role ceiling from live roles every request; effective
  rights = **live role ceiling ∩ token opt-in scopes**. Users create/edit tokens
  only inside their ceiling; no super-admin allowlist bypasses roles. One
  capability per permission ID.
- High-entropy opaque secret (e.g. 64 random chars); store only its SHA-256
  hash for auth lookup. Optional owner re-copy keeps a separately encrypted copy
  verified against the hash before return, failing closed on legacy/corrupt
  rows or lost keys (never silently rotate). Never store/log plaintext.
- Creation shows the URL once; listing never returns the secret. Re-copy is an
  explicit POST (not GET), rate-limited, audited (no secret/URL), `no-store`.
  Revocation idempotent; expiry/revocation checked every call; user deletion
  invalidates tokens. Creation/update/reveal are **human-session mutations**
  (interactive browser session, reject any `Authorization` header) so a leaked
  MCP Bearer cannot mint a replacement; list/revoke may stay Bearer-usable. A
  local-host CLI uses a local human/console session, never the MCP credential.
- Optional IP/CIDR allowlist: validate strictly, use trusted-proxy-resolved IP
  (never raw `X-Forwarded-For`), fail closed on malformed stored values, empty
  by default (cloud clients have dynamic IPs). Abuse controls: per-token rate
  limit keyed by hash plus global tenant/IP bucket; invalid-credential block
  per source IP with atomic counter and uniform 429 + `Retry-After`; failed
  guesses **never** revoke/delete tokens or reveal existence.
- Durable audit row per `tools/call` (incl. denied/invalid): token/user/tenant,
  tool, permission, status, IP, user agent, timestamp. Never argument values,
  secrets, emails, file bytes or PII; logs keep only allowlisted PII-free key
  names. Audit reveals separately (no secret/hash/URL) and define IP retention.
  Queries are tenant-scoped; foreign IDs return 404/denied, not an oracle.

## 5. Configuration UI

- Backend returns a **flat catalog already bounded to the user's live roles**
  (`permission ID → tools with name/description/annotations`); derive display
  groups/labels/read-only badges, never let unknown IDs become selectable.
- Shared create/edit picker restricts scopes to that catalog with bulk toggles
  and display-only counts; server validates; editing never reissues the secret.
  Create form: name, expiry presets (incl. explicit no-expiry), permission
  picker, optional IP allowlist warning about dynamic cloud IPs. Success shows
  URL/secret **once**, masked with reveal/copy and warns it is a password.
- Token list/edit/revoke shows name, scopes, status, last use, masked IP; "show
  URL" triggers audited reveal; revoke confirms existing connections stop;
  never render `token_hash`/secret in lists.
- Deep-linkable **setup/connect page** (profile/settings): name/expiry, scope
  narrowing, create-or-reveal URL, copy URL / CLI login command (`<cli> login
  --url <secret-url>`) / MCP-client config (`type=remote`, URL or Bearer); no
  full secret in GET/query/cacheable response. Copy block example:
  `references/portal-example.md`.
- Tenant-scoped admin usage view: time window, user filter/drilldown, per-user/
  token/tool/daily counts; IP only as distinct count, never rows; no secrets/
  arguments. CSV only from loaded allowlisted fields, escape formula prefixes.
  Portal picker/CSV details: `references/portal-example.md`.

## 6. Companion CLI

- The CLI lives in the **same repository as the main product** (never a
  separate CLI repo) and ships through **GitHub Releases** from that
  repository. At Anomaly Co write it in **Blood**
  (`https://github.com/anomalyco/blood`) with native macOS/Linux/Windows builds:
  pin the toolchain, build/smoke-test/checksum each target in GitHub Actions,
  attach versioned archives to the GitHub Release. Blood is pre-alpha with
  unaudited crypto/TLS: terminate TLS server-side and keep authorization/token
  enforcement server-side; details `references/cli-and-parity.md`.
- Ship a CLI backed by the **same MCP infrastructure**. Two credential layers:
  **Runtime** (`login --url <MCP URL>`, env/stdin or interactive paste) parses
  base URL + secret, stores config atomically mode `0600`, rejects host/server
  mismatch. Send secret in path segment or `Authorization: Bearer` (never query);
  path URL may be called verbatim or rewritten to base `/api/mcp` + Bearer;
  accept both server-side. It runs the same scoped operations as an MCP client
  but **cannot** create/update/reveal tokens. Warn if a secret could reach argv;
  prefer env/stdin; redact path secrets/Bearer values from errors.
  **Administration** (create/reveal/re-copy) requires a human session distinct
  from the MCP token (interactive browser/device login or explicitly host-local
  console session), using the same self-service token API and role ceiling as
  the UI, never accepted as runtime credential or vice versa. A runtime-only
  tool says "manage this token in the setup page".
- Admin session can create/list/reveal/revoke the same secret URL via the UI's
  token API (create prints once, show is explicit audited reveal, revoke
  immediate). Runtime-only CLI executes operations and where allowed lists/
  revokes itself, never mints/reveals. Local cache never bypasses server expiry,
  revocation or role checks.
- **Same operations in CLI:** every MCP capability has a CLI command backed by
  the same route/registry/dispatcher, stable exit codes, `--json`. No CLI-only
  mutations outside the permission ceiling. Listed/called operations reflect
  **live role ∩ token scopes** exactly like `tools/list`: narrowed UI scope
  immediately removes CLI operations; role downgrade denies them at once.
  Human-only commands (approve/publish/send/close period) need separate human/
  host authentication and product-approved boundary, never a runtime MCP URL.
  A confirmation flag is not a credential layer: Spaces' CLI publishes with
  `--confirm-classification` because its boundary allows it; a draft-only portal
  must not copy that (§7). Document/test any CLI subset.

## 7. Safety boundary — drafts instead of execution

- Every project defines a normative boundary matrix (allowed, draft-only,
  human-only) and enforces it in code for every surface (UI, API, MCP, CLI,
  future integrations). Reads/ordinary edits allowed; deletes soft-delete +
  restore; side-effect actions (mail/notification, publish/production, charge/
  payout, close period, hard-delete) human-only. Portal draft-only contract +
  `confirmation_url` links: `references/portal-example.md`; new tools/CLI
  commands/integrations inherit it automatically.
- Enforce at two layers: catalog review (no forbidden tool/route/command) and
  runtime guard during an active tool call blocking outbound mail/notification
  sends and queued mailable/notification jobs (structured tool error). Document
  residual gaps (post-commit queueing, direct transport/provider calls) and test
  them. Human operator CLI actions need separate human authentication.
- Binary transport: inline small results as base64 resource + text summary;
  never buffer large files. Above threshold return short-lived single-use signed
  URL; prefer opaque nonce referencing server-side cached token/tool/arguments
  over values in URL, never raw MCP secret. On use re-check token/tenant/live
  role/capability and re-run route; expired/revoked → 410. Uploads mirror this;
  validate declared and actual size before consuming the link; mirror endpoint
  byte ceilings.

## 8. Tests — completeness, parity and restrictions

- **Bidirectional completeness gate:** deterministic test: every functional
  REST/API route maps to ≥1 MCP tool and every tool maps to a route; stale
  mappings fail. Narrow justified exemptions: non-capability routes (auth/
  bootstrap, health, static docs, single-use file URLs) and a named human-only/
  forbidden class (publish/send/charge/close period) with negative tests proving
  no tool/runtime CLI command exposes them and direct credentialed attempts
  fail. Partial "feature complete" milestones enumerate required capabilities
  and assert each; never rely on tool count. CLI command catalog maps to the
  declared MCP/API subset both ways (missing, orphan or undeclared fails).
- **Role/restriction tests (UI ↔ CLI ↔ MCP):** narrowed UI token + CLI runtime
  login via secret URL → CLI lists/calls only those operations; out-of-scope
  denied non-leaking; runtime CLI cannot create/reveal; admin-session CLI obeys
  same role ceiling; role reduction immediate; cross-tenant denied; config/
  create/reveal/revoke obey interactive-session rule; setup-page commands and
  edit-scope changes match CLI. Forbidden operations absent from catalog/CLI
  and rejected on direct MCP-credential call; draft-only flows return draft + UI
  link and never send/publish; planted send path stopped by runtime guard;
  cookies/UI session headers never authenticate MCP.
- **Real surface + lifecycle:** every registered tool through real JSON-RPC
  `tools/call` ok; direct call without scope rejected though `tools/list` hides
  it; unknown tools reveal nothing; schemas/annotations coherent. Token create/
  list/audit reveal/revoke/expiry, hash-only auth, no secret in list/log/audit;
  CLI login URL/prompt/env, config mode, host mismatch, redaction, revoked
  rejected; brute-force never mutates tokens; malformed IP allowlist fails
  closed; file transport inline vs single-use URL, expiry/revoke → 410, upload
  limits; UI picker/create-once/edit-scope/setup/CSV; optional compat headers/
  cache behavior if used.

## See also

- `references/portal-example.md` — portal map, protocol versions, UI details,
  setup-page copy block, current gap and tests.
- `references/cli-and-parity.md` — CLI URL login/secret management and parity
  gates in `instagram-planer`/Spaces; `agent-config` §3 — consuming MCP.
