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

### Changed

- Aligned `LogOptions.signal` with `exactOptionalPropertyTypes` (`AbortSignal | undefined`) and removed an unnecessary `AsyncIterable<LogEntry>` type assertion in `windows-supervisor-worker`.
- Standardized `remove()` to be idempotent across `child-process`, `windows-supervisor` (including `removeOffline()`), and `systemd`.
- Updated `README.md` with current process adapter status, module layout, and roadmap.
- Wired `createRepositories`, `createProcessAdapter`, and `createAppService` (using `config.shutdownTimeout` as `defaultStopTimeoutMs`) into `commands/serve.ts` and ran reconciliation before `app.listen()`.

### Security

- Hardened process spec validation, adapter resolution, and Windows directory ACLs (`icacls`).
- Blocked Windows reserved device names (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`) in `validators.ts`.
- Rejected prototype-pollution keys (`__proto__`, `constructor`, `prototype`) and NUL bytes in `assertValidEnvEntry()`, built decrypted env maps via `Object.defineProperty`, and omitted plaintext env values from `audit_logs`.

## [0.0.0] - 2026-12-25

### Added

- Initial project

[Unreleased]: https://github.com/bintvn/node-hosting-manager/compare/v0.0.0...HEAD
[0.0.0]: https://github.com/bintvn/node-hosting-manager/releases/tag/v0.0.0
