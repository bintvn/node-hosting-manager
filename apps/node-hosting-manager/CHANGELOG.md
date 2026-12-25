# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `since` timestamp parsing, validation, and filtering in `AppLogStore`, plus RPC forwarding and validation in the Windows supervisor client and worker.
- Minimal `.env` file parser (`utils/env-file.ts`) with fail-fast read errors and consistent `spec.envFilePath` support across `child-process` and `windows-supervisor-worker` (inline env overrides file values).
- Shared `writeJsonAtomic` helper (`utils/atomic-json.ts`) used by both Windows supervisor client and worker.
- Implement database node:sqlite
- Service layer (`src/core/services/`) with domain error classes (`errors.ts`), `AppRecord` and decrypted `app_env_vars` to `AppProcessSpec` mapping/validation (`app-spec.ts`), `createAppService` orchestration (`app-service.ts`), and barrel exports (`index.ts`).
- App lifecycle and env orchestration in `AppService` (`create`, `getById`, `list`, `update`, `setEnv`, `deleteEnv`, `listEnv`, `deploy`, `start`, `stop`, `restart`, `remove`, `status`, `logs`, `reconcile`) with transactional `deployments` and `audit_logs` recording, explicit `actorUserId` checks, and `hardDelete` on `remove()`.
- Startup reconciliation (`appService.reconcile()`) for local-server apps with `desired_state = 'running'`, logging errors per app and continuing startup for healthy apps.
- REST API layer (`src/core/api/`) with JSON envelope and cookie helpers (`http.ts`), Zod v4 schemas with OpenAPI metadata (`x-minahasa-model`, `API_SECURITY`, `ERROR_RESPONSES_PUBLIC`, `ERROR_RESPONSES_PROTECTED` in `schemas.ts`), auth context (`context.ts`), mappers (`mappers.ts`), and SSE log streaming (`streamAppLogsSse` in `sse.ts`).
- Auth, admin, and client routers (`src/core/routers/`), including username/email login, logout, session (`nhm_session` cookie / `Authorization: Bearer`) and `X-API-Key` authentication, client API key CRUD/revoke, app CRUD and lifecycle/log endpoints, secret env masking and reveal, domain CRUD, deployments, reconciliation, and audit logs.
- OpenAPI specification exposing auth, admin, and client routes with Zod request/response validation.
- Interactive `nhm setup` wizard with host/port prompts (defaults from existing config), admin username/email/password (minimum 12 characters with confirmation), and idempotent seeding of the local server (`is_local: 1`) plus the first admin user (scrypt hash); config written with `0600` and existing admins are never overwritten. Core flow verified with `.temp/test-setup-seed.mjs` on Node & Bun after `bun run build`; interactive TTY automation not available.

### Changed

- `nhm serve` sekarang gagal cepat dengan pesan jelas dan exit code 1 (sebelumnya 0) bila konfigurasi belum ada atau database belum memiliki server lokal dan user admin; jalankan `nhm setup` terlebih dahulu. Dicek lewat `.temp/test-serve-preflight.mjs` pada Node & Bun.

- `nhm service install|uninstall|status` command plus `src/core/service.ts`: Windows scheduled task ONSTART + `/RL HIGHEST` (replaces the old supervisor-only boot task) and Linux systemd system scope `/etc/systemd/system/nhm.service` (`WantedBy=multi-user.target`, `Restart=on-failure`, `Environment=NHM_CONFIG_DIR`) for daemon `nhm serve` persistence. Install/uninstall idempotent. Verified with `.temp/test-service.mjs` on Node & Bun.

- `child-process.dispose()` diubah: tidak lagi memanggil `stopInternal()` (tidak mematikan aplikasi produksi), hanya menutup log store dan menghapus dari tracking map. `windows-supervisor.dispose()` (hanya close log socket) dan `systemd.dispose()` (no-op) sudah benar. Dicek lewat `.temp/test-dispose.mjs` pada Node & Bun.

### Fixed

- Case-insensitive Windows environment variable merging in `buildChildEnv`.
- Unhandled auto-restart rejections in `child-process` and `windows-supervisor-worker` with failure logging.
- `AppLogStore` edge cases: numeric `tail` sanitization, skipping disk reads when aborted or closed, and guarding log rotation with `sizeBytes > 0`.
- Included `stdout` in non-zero command errors in `utils/exec.ts`.
- `child-process` `stopInternal()` timeout handling when `waitForProcessExit` returns `false`.
- Per-entry error isolation in `windows-supervisor-worker` `loadPersistedApps()`.
- `systemd` `systemctl show --timestamp=utc`, sub-second `sinceMs` filtering via `__REALTIME_TIMESTAMP`, and `journalctl` `stderr`/exit code checks.
- Added `processAdapter.dispose()` cleanup (isolated with `try/catch`) to the startup error handler in `commands/serve.ts`.
- Resolved adapter status via `processAdapter.list()` with an unregistered fallback (`state: 'stopped'`, `rawState: 'unregistered'`) in `AppService` `list()`, `status()`, and `reconcile()` to avoid errors on DB apps not yet applied to the adapter.
- Resolved duplicate OpenAPI `operationId` conflict (`adminReconcileApps`).
- Updated `sendJsonEnvelope()` and `JsonResponseWriter` in `src/core/api/http.ts` to call `response.status(statusCode)` instead of assigning `response.statusCode` directly, avoiding the `Proxy` `set` trap `TypeError` in `minahasa` `route-contract.js`.
- Removed the required `serverId` field from `CreateClientAppBodySchema` in `src/core/api/schemas.ts` to match `POST /api/client/apps`, which always binds `serverId` to `localServer.id`.

### Changed

- Aligned `LogOptions.signal` with `exactOptionalPropertyTypes` (`AbortSignal | undefined`) and removed an unnecessary `AsyncIterable<LogEntry>` type assertion in `windows-supervisor-worker`.
- Standardized `remove()` to be idempotent across `child-process`, `windows-supervisor` (including `removeOffline()`), and `systemd`.
- Updated `README.md` with current process adapter status, module layout, and roadmap.
- Wired `createRepositories`, `createProcessAdapter`, and `createAppService` (using `config.shutdownTimeout` as `defaultStopTimeoutMs`) into `commands/serve.ts` and ran reconciliation before `app.listen()`.
- Mounted authentication and role (RBAC) middleware at the router level in `src/core/app.ts` so checks execute before route matching.

### Security

- Hardened process spec validation, adapter resolution, and Windows directory ACLs (`icacls`).
- Blocked Windows reserved device names (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`) in `validators.ts`.
- Rejected prototype-pollution keys (`__proto__`, `constructor`, `prototype`) and NUL bytes in `assertValidEnvEntry()`, built decrypted env maps via `Object.defineProperty`, and omitted plaintext env values from `audit_logs`.
- Enforced ownership isolation across client apps, API keys, and domains (returning `404` for non-owned resources) and bound client app creation to the authenticated user and local server.
- Masked secret app environment variable values in `GET /api/client/apps/:appId/env` and `PUT /api/client/apps/:appId/env/:key` via `toPublicEnvVar()`, and recorded `app.env.reveal` audit log entries when revealing decrypted values.

## [0.0.0] - 2026-12-25

### Added

- Initial project

[Unreleased]: https://github.com/bintvn/node-hosting-manager/compare/v0.0.0...HEAD
[0.0.0]: https://github.com/bintvn/node-hosting-manager/releases/tag/v0.0.0
