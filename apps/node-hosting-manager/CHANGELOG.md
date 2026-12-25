# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `since` timestamp parsing, validation, and filtering in `AppLogStore`, plus RPC forwarding and validation in the Windows supervisor client and worker.

### Fixed

- Case-insensitive Windows environment variable merging in `buildChildEnv`.
- Unhandled auto-restart rejections in `child-process` and `windows-supervisor-worker` with failure logging.
- `AppLogStore` edge cases: numeric `tail` sanitization, skipping disk reads when aborted or closed, and guarding log rotation with `sizeBytes > 0`.

### Changed

- Aligned `LogOptions.signal` with `exactOptionalPropertyTypes` (`AbortSignal | undefined`) and removed an unnecessary `AsyncIterable<LogEntry>` type assertion in `windows-supervisor-worker`.
- Updated `README.md` with current process adapter status, module layout, and roadmap.

### Security

- Hardened process spec validation, adapter resolution, and Windows directory ACLs (`icacls`).

## [0.0.0] - 2026-12-25

### Added

- Initial project

[Unreleased]: https://github.com/bintvn/node-hosting-manager/compare/v0.0.0...HEAD
[0.0.0]: https://github.com/bintvn/node-hosting-manager/releases/tag/v0.0.0
