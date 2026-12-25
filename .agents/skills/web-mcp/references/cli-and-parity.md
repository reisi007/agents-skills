# CLI and completeness patterns (`instagram-planer` + Spaces)

Two sibling projects already run a companion CLI over the same MCP / API
infrastructure. Use them as concrete examples when adapting the Web-MCP
pattern; the portal has a management-scoped completeness test but not yet the
companion CLI or the stricter all-route parity gate. A companion CLI always
lives in the same repository as its main product and ships native GitHub
Releases from that repository.

## `instagram-planer` — local-host secret URLs as CLI-managed credentials

- `src/cli.ts` (`igplan agent connect`) creates, lists, shows and revokes
  copyable MCP capability URLs (`agent connect [--name --preset --capability
  --expires-in-days]`, `list`, `show <id> [--copy]`, `revoke <id>`). This is a
  **local-host CLI** that manages the local token store directly; for a hosted
  portal, create/show/reveal/revoke require the separate administrative session
  from the skill, never an MCP runtime token.
- **Deliberate local-host deviation from this skill's create-once/list-no-secret
  rule:** creation prints the full URL, and `list` and `show` also print the
  full URL for active links. The secret is not stored in plaintext: SQLite
  keeps only its SHA-256 hash and the URL secret is deterministically
  re-derivable from a local 0600 HMAC key (`<dataDir>/keys/agent-url.key`;
  missing/corrupt key fails closed). The generated OpenCode config embeds the
  secret in its `url` field (`?access=<secret>`), with no Authorization header
  or env reference. Treat query-string secrets and repeated listing as a
  project-specific deviation, **not a pattern to copy** — prefer the path
  segment (redact in access logs) or `Authorization: Bearer` and never a query
  parameter in new work.
- Capability tokens are the same authorization model as MCP: `tools/list`
  filters by token capability and `tools/call` enforces it independently.
  Approval, publish, scheduling and confirmation are not tools/callable;
  `tests/mcp.test.ts`, `tests/mcp-tokens.test.ts` and
  `tests/agent-connect.test.ts` assert filtering, direct-call denial, cookie
  rejection, audit rows without secrets/arguments, throttle/lockout and CLI
  URL lifecycle. `docs/mcp-evaluation.md` records the scope boundary ("read,
  comment, suggest only; no approval, publish, settings, Meta credentials").

## Spaces — login with the MCP URL, one protocol for every CLI command

- `cmd/spaces-blood-cli` (`docs/blood-cli.md`) logs in with the random MCP URL:
  `login [--server URL] [--url MCP_URL] [--key KEY | --key-stdin]`, or
  `SPACES_MCP_URL` / `SPACES_API_KEY`. It parses server + secret from the URL,
  rejects a mismatch against an explicitly passed `--server` (environment/saved
  server is overridden by the URL origin), stores config atomically mode
  `0600`, and sends the secret only as `Authorization: Bearer` to `/api/v1`
  (and `${server}/auth/me` for login validation). It warns on secrets passed
  through argv, prefers env/stdin, and redacts Bearer values, query strings and
  `/mcp/<secret>` segments from errors/logs.
- Every CLI operation uses the same deployment/API protocol as the server
  (manifest, upload sessions, commit, publish); there is no CLI-only
  filesystem/database shortcut. The feature matrix in `docs/blood-cli.md`
  documents command coverage; approving/publishing uses explicit confirmation
  flags (`--confirm-classification`) under the **same MCP runtime credential**.
  That confirmation flag gates a side effect but is not a separate credential
  layer; Spaces' product boundary allows it, while a draft-only portal must
  not copy publish/approve into its runtime-credential CLI.
- The server exposes the same secret URL through key creation/reveal:
  `POST /api/v1/keys` returns the URL once (`Cache-Control: no-store`),
  `POST /api/v1/keys/{id}/secret` is an audited, rate-limited reveal only for
  browser-admin sessions (delegated MCP/OAuth credentials get uniform 404),
  and `DELETE /api/v1/keys/{id}` revokes immediately. Reveal audit rows store
  key/user/peer-IP/time and never the secret. See `docs/adr/ADR-008-mcp-secret-urls.md`.
  Spaces has no scope-update route; narrowing requires revoke + recreate.
- **Parity gate:** `internal/parity/parity_test.go` (`TestMCPParity`, wired as
  the CI "MCP parity gate") parses source and enforces bidirectional coverage:
  every functional REST route in `restHandler()` has an MCP tool mapping or a
  narrow exemption with rationale, every mapped tool exists in the MCP catalog,
  every catalog tool is referenced, duplicates fail, and stale mappings/
  exemptions fail. `docs/mcp-parity.md` explains the mapping rules and how to
  update the gate when adding/removing a route or tool. This is the stronger
  all-functional-route gate; the portal's existing
  `McpCatalogCompletenessTest` currently covers only `api/management/*`
  controller actions with named exclusions.

## Blood companion CLI — build and GitHub release

- At Anomaly Co the companion CLI is written in Blood
  (`https://github.com/anomalyco/blood`), the language behind Spaces'
  `cmd/spaces-blood-cli` (`docs/blood-cli.md`, ADR-006). Declare HTTP/TLS
  dependencies in `package.blood`/`package.lock`, keep authorization/token/draft
  enforcement server-side, and pin the compiler toolchain (`toolchain: "X.Y.Z"`
  in `workspace.blood`/`package.blood`).
- Blood builds native executables with `blood build --target <target>`:
  supported release targets include `macos-arm64`, `linux-x64`, `linux-arm64`
  and experimental `windows-x64` (see anomalyco/blood `docs/targets.md`). Match
  the target to its runner/OS and verify `--version` and `--help` in CI; do not
  publish binaries built ad hoc on a developer host. Toolchain install in CI:
  `anomalyco/blood/.github/actions/setup-blood@v<version>` supports only macOS
  arm64 and Linux x86_64 hosts; on the Windows runner use the official
  `pwsh -File tools/install/install.ps1 -Version X.Y.Z -InstallRoot ... -NoPathUpdate`
  plus the prerequisites in anomalyco/blood `docs/windows-bootstrap.md` (see
  `docs/releasing.md`).
- Release workflow in the **product repository**: on version tags (or an
  explicit release dispatch), build one archive per target, smoke-test it,
  emit `SHA256SUMS`, and attach archives + checksums to a GitHub Release. Never
  publish a release from a dirty local tree or without the smoke checks.
- Spaces is a CLI/protocol reference, not a release-pipeline reference: its
  `docs/blood-cli.md` records that no Blood compiler job runs in CI because
  Blood requires Clang 16+ locally. Fix that gap in new work by building the
  Blood CLI in CI and releasing the native archives through GitHub Releases.
- Blood is pre-alpha (`std.crypto`/`pkg/tls` unaudited): terminate TLS on the
  server, treat the MCP URL secret as a password (prefer env/stdin over argv;
  never log), redact Bearer/path secrets and store config atomically mode
  `0600`.

## Transferable rules

1. CLI runtime login consumes the same secret URL as MCP clients; parse host +
   secret, fail closed on mismatch, store `0600`, accept paste/prompt +
   env/stdin, redact at every error boundary. Do not copy query-secret URLs or
   repeated URL listing into new work. Token creation/reveal/update needs a
   separate human/administrative session (local-host console or interactive
   browser/device login), never the runtime MCP URL. The portal's
   `PUT /api/mcp/tokens/{id}` is the source of the "edit scopes without
   reissuing the secret" rule; the deep-linkable setup/connect page with CLI
   command + MCP client config is a **new requirement of this skill**, not yet
   implemented in `instagram-planer`, Spaces or the portal.
2. CLI operations call the same API/dispatcher and carry the same token,
   permissions, tenant isolation, audit and runtime guards. Human-only commands
   need separate human/host authentication, never the MCP capability URL.
   Scope narrowing in the UI and live role changes must reflect immediately in
   CLI command/call results, proven by tests.
3. Provide a real completeness test, not a tool count: bidirectional
   route↔tool mapping with justified exemptions (including a named human-only/
   forbidden side-effect class with negative absence tests); milestone tests
   for the explicitly required feature capabilities; CLI command coverage
   bidirectional drift test. Also test the role model end-to-end through the
   CLI with a restricted-scope token.
4. Enforce restrictions in code and tests: draft-only portal operations,
   no send/publish/charge/close-period/hard-delete via MCP or MCP-credential
   CLI; runtime send gate plus negative tests for forbidden operations.
5. Keep the CLI in the main product repository and release it from there as
   versioned native GitHub Releases (Blood at Anomaly Co; pinned toolchain,
   per-target build + smoke checks + checksums in CI).
