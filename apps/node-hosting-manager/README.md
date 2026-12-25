# node-hosting-manager

A cross-platform, self-hosted Node.js web hosting control panel and CLI (`nhm`) for managing servers, domains, websites, Node.js applications, and user accounts.

> **Status:** Under active development. The cross-platform process management layer (`src/process/`) is complete and verified (`bun run typecheck && bun run build`), while the database layer, REST API/SSE endpoints, and frontend integrations are currently next on the roadmap.

## Current Status

### Completed

- **Process Adapter Framework (`src/process/`)**
  - Unified `ProcessAdapter` contract with strict input validation (`validators.ts`) and adapter resolution (`resolve.ts`).
  - `child-process` adapter for local development and fallback (auto-restart with crash-loop backoff, case-insensitive env merging on Windows, graceful IPC / `taskkill` / POSIX signals).
  - `windows-supervisor` persistent daemon for Windows production using Named Pipe RPC, timing-safe token authentication, atomic state persistence (`supervisor-state.json`), `icacls` directory ACL hardening (`SYSTEM` and `Administrators` SIDs), and `schtasks` boot task helpers.
  - `systemd` adapter for Linux production (`system` and `user` scopes, `0o600` environment files, resource limits, and `journalctl` JSON log streaming with `--since`).
- **Log Storage & Streaming**
  - Rotating file-based `AppLogStore` (5 MB rotation, 512 KB tail read, 500-entry live buffer, serialized read/write queue).
  - Standardized `LogOptions` across all adapters: `tail`, `follow`, `since`, and `signal` (`AbortSignal`).
- **Verification**
  - Lifecycle testing completed on Windows (`windows-supervisor`) and Linux VPS (`systemd`).
  - `bun run typecheck` and `bun run build` pass cleanly.

### Roadmap

- [ ] `node:sqlite` database schema, migrations, and repository layer
- [ ] Service layer and `desired_state` reconciliation on startup
- [ ] REST API and Server-Sent Events (SSE) live log streaming endpoints (`Minahasa.js`)
- [ ] Authentication, sessions/tokens, and role-based access control
- [ ] CLI integration (`nhm setup`, `nhm serve`, and boot task/service wiring)
- [ ] Frontend integration (`apps/dashboard` and `apps/client`)
- [ ] Reverse proxy, domain, and TLS management
- [ ] `launchd` / `launchd-user` adapter support for macOS
- [ ] End-to-end integration tests and security audit

## Process Adapters

| Adapter                    | Target                                   | Persistent Across Reboot | Log Source                     | Notes                                                     |
| -------------------------- | ---------------------------------------- | ------------------------ | ------------------------------ | --------------------------------------------------------- |
| `child-process`            | Windows / Linux / macOS (dev & fallback) | No                       | `AppLogStore` (`combined.log`) | In-process lifecycle with crash-loop protection           |
| `windows-supervisor`       | Windows (production)                     | Yes (with boot task)     | `AppLogStore` (`combined.log`) | Detached worker via Named Pipe RPC and ACL hardening      |
| `systemd`                  | Linux (production)                       | Yes                      | `journalctl` (`-o json`)       | Supports resource limits and `0o600` env files            |
| `launchd` / `launchd-user` | macOS (planned)                          | —                        | —                              | Not yet implemented; `auto` falls back to `child-process` |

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
nhm setup  # Configure host, port, and initial settings before starting
nhm serve  # Start the server
```

## Development

Clone the monorepo and install workspace dependencies with Bun:

```bash
git clone [https://github.com/bintvn/node-hosting-manager.git](https://github.com/bintvn/node-hosting-manager.git)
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

## Process Module Layout

```text
apps/node-hosting-manager/src/process/
├── types.ts                              # Core ProcessAdapter & spec/log contracts
├── validators.ts                         # App ID, spec, and resource limit validation
├── resolve.ts                            # Adapter selection & safe execArgv filtering
├── adapters/
│   ├── child-process.ts                  # Dev/fallback adapter & shared child helpers
│   ├── systemd.ts                        # Linux systemd adapter
│   ├── windows-supervisor.ts             # Windows Named Pipe client & schtasks helpers
│   └── windows-supervisor-worker.ts      # Windows supervisor daemon & ACL hardening
└── utils/
    ├── exec.ts                           # Safe execFile wrapper (shell: false)
    └── log-store.ts                      # Rotating JSONL log store & async stream
```

## Notes

- When updating `windows-supervisor-worker.ts` on Windows, stop any running supervisor daemon first so the updated worker handles new RPC options (such as `since`).
- `spec.envFilePath` is currently wired in `systemd.ts`; parity in `child-process.ts` and `windows-supervisor-worker.ts` is pending.
