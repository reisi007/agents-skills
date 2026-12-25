# Portal reference implementation

The general pattern in [`../SKILL.md`](../SKILL.md) was extracted from
`portal.reisinger.pictures`, which exposes its existing `/api` operations as a
remote MCP server (spec: `features/mcp/01-access-tokens-and-tool-permissions.md`,
decisions D-139/D-140). This file maps the technology-independent pieces to
that concrete Laravel + React codebase so another project can study it.

## Layout map

| Concern | Portal location |
|---|---|
| Contract and decisions | `features/mcp/01-access-tokens-and-tool-permissions.md` |
| Routes and auth boundaries | `backend/routes/api.php` (self-service routes 385-402, browser-session-only 403-407, signed file links 409-414, JSON-RPC 417-423, usage 695) |
| JSON-RPC endpoint | `backend/app/Http/Controllers/McpController.php` |
| Self-service token/catalog/usage API | `backend/app/Http/Controllers/McpAccessController.php` |
| File link endpoints | `backend/app/Http/Controllers/McpFileTransferController.php` |
| Token guard | `backend/app/Auth/McpOpaqueGuard.php`, `backend/app/Providers/AppServiceProvider.php` (`Auth::extend('mcp_opaque'…)`, throttles) |
| Console-session-only guard | `backend/app/Http/Middleware/BrowserSessionOnly.php` |
| Token lifecycle / hashing / IP allowlist / brand check | `backend/app/Services/Mcp/McpAccessTokenService.php`, `backend/app/Models/McpAccessToken.php` |
| Invalid-credential block | `backend/app/Services/Mcp/McpBruteForceGuard.php` |
| Tool registry (single source of truth) | `backend/app/Services/Mcp/McpToolRegistry.php` |
| Dispatch, argument validation, route re-entry, audit | `backend/app/Services/Mcp/McpToolDispatcher.php` |
| Runtime send gate | `backend/app/Providers/McpSafetyServiceProvider.php`, `backend/app/Services/Mcp/McpExecutionContext.php` |
| Binary/upload signed links | `backend/app/Services/Mcp/McpFileTransferService.php` |
| Manual PDF capture | `backend/app/Services/Mcp/McpDocumentRenderService.php` |
| Schema | `backend/database/migrations/V096__create_mcp_access_tokens.php` (`mcp_access_tokens`, `mcp_tool_calls`, `mcp_token_reveals`) |
| Limits / budgets | `backend/config/mcp.php` (`MCP_THROTTLE_*`, `MCP_REVEAL_*`, `MCP_BRUTE_FORCE_*`, `MCP_DOCUMENT_MAX_BYTES`, `MCP_FILE_*`, `MCP_FILE_URL_TTL_SECONDS`, `endpoint_upload_max_bytes`) |
| UI data/logic | `frontend/src/logic/useMcpAccess.ts`, `frontend/src/api.ts` (MCP types/hooks) |
| UI views/components | `frontend/src/ui/McpAccessView.tsx`, `frontend/src/ui/management/ManagementMcpUsageView.tsx`, `frontend/src/ui/components/McpPermissionPicker.tsx`, `frontend/src/ui/components/McpIpAllowlistEditor.tsx` |
| E2E | `frontend/tests/e2e/client/mcp-access.spec.ts`, `frontend/tests/e2e/admin/management-action-draft-prefill.spec.ts` (`@feature:mcp`) |
| Backend tests | `backend/tests/Feature/Mcp/*`, `backend/tests/Unit/Mcp/*` (JSON-RPC, access control, token lifecycle/reveal, file transport, every-tool coverage, waves 1-4); `McpCatalogCompletenessTest` covers every `api/management/*` action ↔ tool or named D-140 exclusion |

## Why the portal code is shaped this way

- **Registry = route map.** `McpToolRegistry::TOOLS` is a permission-ID-keyed
  array of definitions; each `handler` names verb, URI with placeholders,
  route/query/body argument names and server-fixed values. `McpController`
  serializes the same registry into `tools/list`. `McpToolDispatcher` validates
  arguments, then builds an internal request and calls `Route::dispatch()` with
  the token owner temporarily pinned on the `api` guard and the outer request
  restored in `finally`.
- **Two protocol eras in one controller.** Legacy `initialize` answers
  `2025-11-25`; `server/discover` advertises `["2026-07-28", "2025-11-25"]` and
  always emits its modern `resultType`/`ttlMs`/`cacheScope` fields. Other
  responses (`initialize`, `tools/list`, `tools/call`) get `resultType` and
  cache fields only when the request claims the modern version via
  `withProtocolMeta()`; `tools/call` never gets cache fields.
  `McpController::validateModernHeaders` enforces `MCP-Protocol-Version`/
  `Mcp-Method` agreement.
- **Permission shape.** Permission IDs are strings such as `ea.entry.create`.
  `McpToolRegistry::permissionsFor()` filters by live role capability;
  `McpAccessController::catalog()` returns the flat user-scoped list. Token
  `scopes` are validated against that ceiling on issue/update, and
  `McpToolDispatcher::call()` re-checks `assertAllowed()` plus the per-tool
  capability at call time. Registry count at the time of extraction: 235 tools
  in 128 permission IDs — re-measure with the snippet in the feature spec
  rather than assuming this number.
- **Token reveal trade-off.** `mcp_access_tokens.token_hash` is the only auth
  lookup; `secret_encrypted` is an Eloquent-encrypted copy for owner re-copy.
  `McpAccessToken::revealableSecret()` decrypts and compares the hash before
  returning, so legacy rows/corrupt ciphertext fail closed. Issuing/updating/
  revealing are behind `BrowserSessionOnly`, which rejects any
  `Authorization` header while list/revoke remain usable with a Bearer.
- **UI catalog derivation.** The API sends only the flat
  `{permissions: [{id, tools}], ttl_days_max}`; `useMcpAccess.ts` derives
  display groups (`invoice.*` → `invoice`) and labels, counts unique known
  IDs/tool names, and keeps unknown IDs out of submissions. Backend remains
  authoritative on every save.
- **UI picker/CSV/token micro-details (portal specifics).** `McpPermissionPicker`
  uses native indeterminate checkboxes, an all/group bulk toggle operating only
  on known catalog IDs without disturbing other selections, and display-only
  counters `X von Y Berechtigungen · A von B Tools`; the CSV export is built
  client-side only from already-loaded allowlisted fields and escapes leading
  `= + - @` formula characters. `McpAccessView` shows the created URL once with
  a masked/reveal-copy control; `PUT /api/mcp/tokens/{id}` edits scopes without
  reissuing the secret; reveal is a separate audited POST with `no-store`; list
  payloads carry `last_used_ip_masked` and `secret_available`, never the hash or
  secret.
- **Target setup/connect page copy block (not yet implemented).** It should
  show the secret URL once/revealed, the exact CLI command and an MCP-client
  config, with copy buttons and a password warning:

```text
MCP URL   https://host/api/mcp/<secret>
CLI       <cli> login --url 'https://host/api/mcp/<secret>'
Client    type=remote, url=https://host/api/mcp/<secret>  (or Bearer header)
```

- **Side-effect boundary.** No tool sends mail or notifications or closes a
  period. Business actions that need release create `action_drafts` and return
  a `confirmation_url` to the existing UI; `McpSafetyServiceProvider` listens
  to `MessageSending`, `NotificationSending` and `JobQueueing` and throws while
  `McpExecutionContext::isActive()` (for `JobQueueing`, only queued mailable/
  notification jobs `SendQueuedMailable`/`SendQueuedNotifications`). This is
  catalog review plus a runtime guard, not a complete sandbox: post-commit
  queueing (`ShouldQueueAfterCommit`) and code calling a transport/provider
  directly bypass the event listeners, so catalog review and tests remain
  required (documented in the feature spec §D-140).
- **File transport.** Results up to `mcp.file_base64_max_bytes` return an MCP
  resource blob; larger results return `transport: "url"` with a signed
  one-time route. Uploads accept `content_base64` inline or return
  `transport: "upload_url"`. `McpFileTransferService::consume()` uses a cache
  marker keyed by a random nonce for single use and re-runs token/brand/role/
  capability checks. `endpoint_upload_max_bytes` mirrors the app's own
  validation ceilings so the dispatcher fails before minting a URL.

## Minimal registry entry shape

Every definition requires `name`, `capability`, `description`, `annotations`,
`schema`, `required` and a `handler` mapping to an existing route:

```text
'ea.entry.read' => [[
  'name' => 'ea.entry.list',
  'capability' => 'accounting',
  'description' => 'Listet Buchungen auf.',
  'annotations' => ['readOnlyHint' => true, 'destructiveHint' => false,
                    'openWorldHint' => false],
  'schema' => ['year' => 'int', 'month' => 'int'],
  'required' => [],
  'handler' => ['verb' => 'GET', 'uri' => '/api/management/ea/entries',
                'route' => [], 'query' => ['year', 'month'], 'body' => []],
]]
```

`tools/list` serializes the schema into JSON Schema; `tools/call` resolves the
same definition, validates arguments, checks live role ∩ token scopes and the
`capability`, and dispatches to the existing route with the token owner pinned.

## Minimum adoption recipe for another stack

1. Write the tool catalog as data next to your existing routes; map each tool
   to an existing endpoint and argument field. Do not create parallel business
   handlers.
2. Add a dedicated MCP credential guard (hash lookup only, live user/tenant/
   role lookup every request, never the browser cookie) and a POST-only
   JSON-RPC handler for `initialize`, `notifications/initialized`,
   `server/discover`, `tools/list`, `tools/call`.
3. Add token + audit tables (token hash, encrypted copy if re-copy is wanted,
   scopes as JSON, expiry/revocation, counters, call audit, reveal audit) and
   self-service routes split into interactive-session-only mutations vs
   runtime-usable list/revoke.
4. Build the UI around the backend's flat, already-filtered permission catalog:
   shared picker, explicit reveal, usage view, and secret-once warning.
5. Add the companion CLI over the same token store/API/MCP surface: runtime
   login with the secret URL, every MCP operation available as a command, no
   CLI-only mutations, no secrets in logs/argv/query. Secret URL
   create/list/reveal/revoke uses the separate human/admin session (never the
   runtime MCP token). Keep the CLI in this repository and release native
   macOS/Linux/Windows binaries through GitHub Releases (Blood at Anomaly Co;
   see `cli-and-parity.md`).
6. Enforce the side-effect boundary at both catalog and runtime levels; add
   signed single-use file transport before exposing any PDF/binary tool.
7. Copy the test matrix from `backend/tests/Feature/Mcp/`,
   `frontend/tests/e2e/client/mcp-access.spec.ts` and the parity gates in
   `cli-and-parity.md`: direct-call denial, every tool through JSON-RPC,
   brand isolation, no-send proof, draft-only restriction tests, bidirectional
   route↔tool completeness with narrow exemptions, CLI coverage and token/file
   lifecycle.

## Current gap

The portal has the MCP endpoint, token/UI configuration, a management-scoped
completeness test (`McpCatalogCompletenessTest`: every `api/management/*`
controller action maps to a registry tool or a named D-140/security exclusion,
every tool handler resolves to a real route, tool names are unique) and
backend/frontend tests. It does **not** yet have a companion CLI, a dedicated
setup/connect page that prints the CLI login command + MCP client config beside
the URL, or the stricter all-functional-REST-route source-parsed parity gate +
CLI parity gate described in `cli-and-parity.md`. Tracked in the portal
repository: #535 companion CLI in Blood in the portal repo with native
macOS/Linux/Windows builds and GitHub Releases, #536 setup/connect page, #537
full REST/API ↔ MCP ↔ CLI parity and role/restriction tests. Adding the CLI
should follow §§1, 6, 8 of the skill: reuse the existing token routes and
dispatcher, make every existing MCP capability available as a CLI command,
keep config/ops actions behind their existing human authority, and add the
completeness/restriction tests described there.
