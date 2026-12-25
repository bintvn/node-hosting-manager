# node-hosting-manager

A cross-platform, self-hosted Node.js web hosting control panel and CLI (`nhm`) for managing servers, domains, websites, Node.js applications, and user accounts.

> **Status:** Under active development. Phases 1–7 are complete and verified (`src/process/`, `src/core/db/`, `src/core/services/`, `src/core/api/`, auth/admin/client routers, `src/core/app.ts`, `src/commands/serve.ts`, `src/commands/setup.ts`, `src/core/setup.ts`, `src/core/service.ts`, `src/commands/service.ts`). Frontend integration is next on the roadmap.

## Current Status

### Completed

- **Process Adapter Framework (`src/process/`)**
  - Unified `ProcessAdapter` contract with strict input validation (`validators.ts`, including Windows reserved device name blocking), idempotent `remove()` across all adapters, and adapter resolution (`resolve.ts`).
  - `child-process` adapter for local development and fallback (auto-restart with crash-loop backoff, case-insensitive env merging on Windows, `envFilePath` support, graceful IPC / `taskkill` / POSIX signals, and timeout handling to `'failed'`).
  - `windows-supervisor` persistent daemon for Windows production using Named Pipe RPC, timing-safe token authentication, atomic state persistence (`supervisor-state.json` via `writeJsonAtomic`), per-entry error isolation in `loadPersistedApps()`, `envFilePath` support, `since` RPC forwarding, `icacls` directory ACL hardening (`SYSTEM` and `Administrators` SIDs), and `schtasks` boot task helpers.
  - `systemd` adapter for Linux production (`system` and `user` scopes, `0o600` environment files, resource limits, `--timestamp=utc`, and `journalctl` JSON log streaming with sub-second `__REALTIME_TIMESTAMP` `since` filtering and `stderr`/exit code checks).
  - Shared utilities: `utils/exec.ts` (`execFile`, `shell: false`, includes `stdout` on non-zero errors), `utils/env-file.ts` (minimal `.env` parser, fail-fast read errors, anti-prototype pollution), and `utils/atomic-json.ts` (mode `0o600` temp file + atomic rename).
- **Database Layer (`src/core/db/`)**
  - Zero-dependency `node:sqlite` (`DatabaseSync`) layer verified on Node.js `v24.15.0` and Bun `1.5.0` (`WAL`, `foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`, nested `BEGIN IMMEDIATE` / `SAVEPOINT` transactions).
  - Transactional migrations (`schema_migrations`, `001_initial_schema`) across 9 tables (`servers`, `users`, `sessions`, `api_keys`, `apps`, `domains`, `app_env_vars`, `deployments`, `audit_logs`), each using 5 `BaseEntity`-style base columns (`id`, `created_at`, `updated_at`, `deleted_at`, `disabled`).
  - Zero-dependency `node:crypto` secret helpers (`crypto.ts`): `AES-256-GCM` encryption with a 32-byte `master.key` (`0o600` on non-Windows) and `scrypt` + `timingSafeEqual` password hashing.
  - Strict row-mapping utilities (`row-utils.ts`) and per-table repositories (`repositories/`).
- **Service Layer & Reconciliation (`src/core/services/`)**
  - `createAppService` orchestrating `DB`, `Repositories`, and `ProcessAdapter` with centralized domain error classes (`errors.ts`) and `AppRecord` + decrypted `app_env_vars` to `AppProcessSpec` mapping/validation (`app-spec.ts`).
  - Full app lifecycle and env management (`create`, `getById`, `list`, `update`, `setEnv`, `deleteEnv`, `listEnv`, `deploy`, `start`, `stop`, `restart`, `remove`, `status`, `logs`, `reconcile`) with transactional `deployments` and `audit_logs` recording (no plaintext env values in audit logs), explicit `actorUserId` validation, `hardDelete` on `remove()`, and unregistered fallback status (`state: 'stopped'`, `rawState: 'unregistered'`) via `processAdapter.list()`.
  - Startup reconciliation (`appService.reconcile()`) wired into `src/commands/serve.ts` for local-server apps with `desired_state = 'running'` (logs per-app errors and continues startup), plus isolated `processAdapter.dispose()` cleanup on startup failures.
- **REST API, Auth/RBAC & SSE Streaming (`src/core/api/`, `src/core/routers/`, `src/core/app.ts`)**
  - `Minahasa.js` server integration with Zod v4 request/response validation, OpenAPI metadata (`x-minahasa-model`, `API_SECURITY`, `ERROR_RESPONSES_PUBLIC`, `ERROR_RESPONSES_PROTECTED`), standardized JSON envelopes, and cookie helpers (`http.ts` using `response.status(statusCode)`).
  - Authentication via session (`nhm_session` `HttpOnly` cookie or `Authorization: Bearer`) and `X-API-Key`, supporting username/email login and logout invalidation.
  - Router-level authentication and RBAC middleware mounted in `src/core/app.ts` before route matching, enforcing `/api/admin` (`admin` role) and `/api/client` ownership isolation (non-owned resources return `404`).
  - Admin and client endpoints covering servers, users, apps (CRUD, `status`, `deploy`, `start`, `stop`, `restart`), domains, API keys (CRUD, revoke, delete), deployments, reconciliation (`adminReconcileApps`), and audit logs.
  - Client app creation (`POST /api/client/apps`) binds `serverId` to the local server and `ownerId` to the authenticated user.
  - Secret env masking via `toPublicEnvVar()` on env list/set endpoints, plus an explicit reveal endpoint (`GET /api/client/apps/:appId/env/:key/reveal`) that records `app.env.reveal` audit log entries.
  - Live log streaming over Server-Sent Events (`streamAppLogsSse` in `sse.ts`) with `?tail=`, `?since=`, and `?follow=`.
- **Log Storage & Streaming**
  - Rotating file-based `AppLogStore` (5 MB rotation, 512 KB tail read, 500-entry live buffer, serialized read/write queue, `since` filtering, and numeric `tail` sanitization).
  - Standardized `LogOptions` across all adapters: `tail`, `follow`, `since`, and `signal` (`AbortSignal | undefined`).
- **Verification**
  - Lifecycle testing completed on Windows (`windows-supervisor`, including `since` filtering) and Linux VPS (`systemd`).
  - `bun run typecheck && bun run build` passes cleanly.
  - Database and service-layer integration scripts pass on both `node v24.15.0` and `bun 1.5.0` (`.temp/test-db.mjs` and `.temp/test-app-service.mjs`).
  - REST API & SSE integration tests pass on both `node v24.15.0` and `bun 1.5.0` (`.temp/test-api.mjs` with `NHM_PROCESS_ADAPTER=child-process`).

### Roadmap

- \[x\] `node:sqlite` database schema, migrations, and repository layer
- \[x\] Service layer and `desired_state` reconciliation on startup
- \[x\] REST API and Server-Sent Events (SSE) live log streaming endpoints (`Minahasa.js`, Zod v4, OpenAPI 3.2.1)
- \[x\] Authentication, sessions / API keys, and role-based access control
- [x] CLI integration (`nhm setup`, `nhm serve`, `nhm service install|uninstall|status`, and boot task/service wiring)
- \[ \] Frontend integration (`apps/dashboard` and `apps/client`)
- \[ \] Reverse proxy, domain, and TLS management
- \[ \] `launchd` / `launchd-user` adapter support for macOS
- \[ \] End-to-end integration tests, Windows `data/` ACL hardening (`nhm.db`, `master.key`), and security audit

## Requirements

- **Node.js:** `>= 24.15.0` (required for `node:sqlite`)
- **Bun:** `1.5.0` (workspace tooling and runtime parity)

## Process Adapters

| Adapter                    | Target                                   | Persistent Across Reboot | Log Source                     | Notes                                                                             |
| -------------------------- | ---------------------------------------- | ------------------------ | ------------------------------ | --------------------------------------------------------------------------------- |
| `child-process`            | Windows / Linux / macOS (dev & fallback) | No                       | `AppLogStore` (`combined.log`) | In-process lifecycle, crash-loop protection, `.env` parity, idempotent `remove()` |
| `windows-supervisor`       | Windows (production)                     | Yes (with boot task)     | `AppLogStore` (`combined.log`) | Detached worker via Named Pipe RPC, atomic state, `.env` parity, ACL hardening    |
| `systemd`                  | Linux (production)                       | Yes                      | `journalctl` (`-o json`)       | Resource limits, `0o600` env files, UTC `__REALTIME_TIMESTAMP` filtering          |
| `launchd` / `launchd-user` | macOS (planned)                          | —                        | —                              | Not yet implemented; `auto` falls back to `child-process`                         |

### Adapter Selection

Set `NHM_PROCESS_ADAPTER` to override automatic adapter selection:

```text
auto | child-process | systemd | systemd-user | windows-supervisor | launchd | launchd-user
```

## Installation

```bash
npm i -g node-hosting-manager
```

## CLI Usage

```bash
nhm -v     # Version check
nhm -h     # See available commands
nhm setup  # Run interactive setup wizard (host, port, admin account, seed local server)
nhm service install  # Install nhm serve as boot-time daemon (Windows ONSTART / Linux systemd system scope)
nhm service uninstall  # Remove boot-time daemon
nhm service status  # Check if boot-time daemon is installed
nhm serve  # Start the server (fails fast if not yet set up)
```

## Development

Clone the monorepo and install workspace dependencies with Bun:

```bash
git clone https://github.com/bintvn/node-hosting-manager.git
cd node-hosting-manager
bun install
```

### Backend (`apps/node-hosting-manager`)

Run the setup wizard:

```bash
cd apps/node-hosting-manager
bun dev:setup
```

Start the backend server in development mode:

```bash
cd apps/node-hosting-manager
bun dev:serve
```

Run typechecking and build verification:

```bash
bun run typecheck && bun run build
```

Run database, service, and API integration checks (Node.js and Bun):

```bash
node .temp/test-db.mjs
bun .temp/test-db.mjs
node .temp/test-app-service.mjs
bun .temp/test-app-service.mjs
NHM_PROCESS_ADAPTER=child-process node .temp/test-api.mjs
NHM_PROCESS_ADAPTER=child-process bun .temp/test-api.mjs
```

On PowerShell, set `$env:NHM_PROCESS_ADAPTER = 'child-process'` before running `.temp/test-api.mjs`.

### Dashboard Frontend (`apps/dashboard`)

```bash
cd apps/dashboard
bun dev
```

### Client Frontend (`apps/client`)

```bash
cd apps/client
bun dev
```

## Module Layout

```text
apps/node-hosting-manager/src/
├── commands/
│   ├── serve.ts                          # Wires DB, repos, adapter, appService, app, reconcile & shutdown
│   ├── setup.ts                          # Interactive setup wizard + idempotent DB seed (local server + admin user)
│   └── service.ts                        # nhm service install|uninstall|status (boot-time daemon for nhm serve)
├── core/
│   ├── app.ts                            # Minahasa app, OpenAPI spec, static assets & router-level auth/RBAC
│   ├── api/
│   │   ├── http.ts                       # JSON envelopes, cookie helpers, error mapping & response.status()
│   │   ├── schemas.ts                    # Zod v4 schemas & OpenAPI metadata
│   │   ├── context.ts                    # ApiDependencies & getAuthContext helper
│   │   ├── mappers.ts                    # toPublicEnvVar, recordAudit & unique-constraint helpers
│   │   └── sse.ts                        # streamAppLogsSse live log streaming helper
│   ├── routers/
│   │   ├── client/
│   │   │   ├── apps.router.ts            # Owned app CRUD, lifecycle, SSE logs & env mask/reveal routes
│   │   │   └── api-keys.router.ts        # Owned API key CRUD, revoke & delete routes
│   │   └── ...                           # Auth, admin & remaining client routers
│   ├── db/
│   │   ├── index.ts                      # DatabaseSync singleton, pragmas, transactions & encrypt/decrypt
│   │   ├── crypto.ts                     # master.key, AES-256-GCM secrets & scrypt password hashing
│   │   ├── migrations.ts                 # schema_migrations & 001_initial_schema (9 tables)
│   │   ├── types.ts                      # BaseRecord, enums & table record types
│   │   ├── row-utils.ts                  # Strict SQLite row guards & mappers
│   │   └── repositories/
│   │       ├── index.ts                  # createRepositories barrel & type exports
│   │       ├── servers.ts
│   │       ├── users.ts
│   │       ├── sessions.ts
│   │       ├── api-keys.ts
│   │       ├── apps.ts
│   │       ├── domains.ts
│   │       ├── app-env-vars.ts
│   │       ├── deployments.ts
│   │       └── audit-logs.ts
│   ├── service.ts                        # Boot-time persistence: Windows schtasks ONSTART + /RL HIGHEST, Linux systemd system scope
│   ├── setup.ts                          # Core setup seeding logic (local server, admin user, config write)
│   └── services/
│       ├── index.ts                      # Barrel exports for AppService, spec helpers & errors
│       ├── errors.ts                     # Domain ServiceError hierarchy & isServiceError guard
│       ├── app-spec.ts                   # AppRecord + env mapping, env guards & spec validation
│       └── app-service.ts                # App lifecycle, env, deployments, audit logs & reconcile
└── process/
    ├── types.ts                          # Core ProcessAdapter & spec/log contracts
    ├── validators.ts                     # App ID (incl. Windows reserved names), spec & limit validation
    ├── resolve.ts                        # Adapter selection & safe execArgv filtering
    ├── adapters/
    │   ├── child-process.ts              # Dev/fallback adapter & shared child helpers
    │   ├── systemd.ts                    # Linux systemd adapter
    │   ├── windows-supervisor.ts         # Windows Named Pipe client & schtasks helpers
    │   └── windows-supervisor-worker.ts  # Windows supervisor daemon & ACL hardening
    └── utils/
        ├── exec.ts                       # Safe execFile wrapper (shell: false)
        ├── env-file.ts                   # Minimal fail-fast .env file parser
        ├── atomic-json.ts                # Atomic JSON writer (mode 0o600 temp file)
        └── log-store.ts                  # Rotating JSONL log store & async stream
```

## Notes

- When updating `windows-supervisor-worker.ts` on Windows, stop any running supervisor daemon first so the updated worker handles new RPC options (such as `since`).
- On Windows, `auto` adapter selection spawns `process.argv[1]` as the `__windows-supervisor` worker. When running standalone scripts or integration tests outside the CLI entrypoint (such as `.temp/test-api.mjs`), set `NHM_PROCESS_ADAPTER=child-process`.
- `spec.envFilePath` parity is implemented across `child-process`, `windows-supervisor-worker`, and `systemd`: inline env values override file values, and unreadable files fail fast.
- `remove()` is idempotent at the adapter level; existence checks (`AppNotFoundError` / `404`) are handled in `AppService` against the database.
- The SQLite database (`nhm.db`) and encryption key (`master.key`) are stored under `<configDirPath>/data/` (`0o600` enforced on non-Windows; Windows ACL hardening for `data/` is scheduled for the security audit phase). When testing with `dbPath: ':memory:'`, pass a temporary `configDirPath` or `masterKeyPath` to avoid creating `master.key` in `~/.nhm/data/`.
- `appService.listEnv()` and `setEnv()` return decrypted plaintext values; the REST API masks entries with `isSecret === true` via `toPublicEnvVar()` and exposes explicit reveal endpoints that record `app.env.reveal` audit log entries.
- Inside `Minahasa.js` route-contract handlers (`minahasa@0.0.15`), `response` is wrapped in a `Proxy` that rejects direct `response.statusCode` writes; `src/core/api/http.ts` uses `response.status(statusCode)` instead.
