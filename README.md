English | [中文](README.zh.md)

# dsh-toolset

An in-process plugin toolset for DSH (DeepSeek Harness): a set of TypeScript plugins mounted into the DSH session process as cordis bundles. It ships the cross-session base layer (sync, memory, events, boundaries, tool and command registration), the composition and execution layer (channels, guidance, constraints, autonomous advance, script execution), a flow engine with fixed decomposition modes, the file/orchestration tool surfaces, and a homegrown terminal UI (TUI) — a third way to interact with DSH alongside the Web UI and the CLI.

The current version is the **new generation**: the previous 41 packages were removed and 21 packages were rebuilt batch by batch from the empty tree; the deferred `preference-analysis` skeleton package was removed on 2026-12-23, leaving 20 packages, and `auto-approve` was added on 2026-12-24, bringing the current total to 21 packages. The plan of record lives in `docs/new-generation/` (`PACKAGES.md` = requirements, `IMPLEMENTATION.md` = interfaces and batches); this README describes the new generation as built.

Progress: batches 0–8 are complete, all 21 packages exist today (seven layers below), and batch acceptance and documentation write-back have passed. Passed batches and completed follow-up items are listed in `docs/archived/2026-12-13-backlog-new-gen-completed-index.md`. All recorded rc.4 follow-ups (including TUI `/tools` and `/fork`) are completed; open items are tracked in `docs/BACKLOG.md` §1.

For agent-facing collaboration rules, see `AGENTS.md` in the repository root. For DSH contract notes shared across plugins, see `docs/host/DSH-CTX-API.md` (read-only reference; the latest comparison is `docs/host/HOST-UPGRADE-0.3.0-rc.4.md`).

## Composition

The repository contains the `TUI/` terminal UI package and 20 in-process plugins (21 packages in total), all standalone npm packages (`@dsh-toolset/*`). Plugins are built bottom-up in seven layers (L1–L7) plus the UI package (TUI); a package only depends on packages below it or in the same layer.

| Layer | Package                              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI    | **TUI** (`TUI/`, `@dsh-toolset/tui`) | Terminal UI: title bar, status column, session area, turn area, input area, prompt line and status line; event-driven rendering; 40 local slash commands (including 6 legacy aliases); panels; session restore with history replay; usage and cache segment on the status line; local shell mode; herdr panel status reporting (legacy `herdr-integration`: working / blocked / idle); zero third-party runtime dependencies |
| L1    | **c-sync**                           | Shared-resource management across sessions: registration, numbered allocation with waiting, wake, cross-process exclusive lease, clock and timers, session alias map (dedicated Redis + in-process base)                                                                                                                                                                                                                     |
| L1    | **c-boundary**                       | Gathers every step of a tool call (before execution / at approval / after execution) into one context per `callId` and agent, and hands it wholesale to decision makers (allow / deny / escalate) and observers                                                                                                                                                                                                              |
| L1    | **c-cascade**                        | One subscription surface for host events: notify (forwarded as-is) and hook (passes `(payload, next)` through with `prepend` and rewrite semantics)                                                                                                                                                                                                                                                                          |
| L1    | **c-command**                        | Command structure declaration (multi-level subcommands, parameter schema, validation) plus parsing, matching, validation and routing; lexing comes from c-parse                                                                                                                                                                                                                                                              |
| L1    | **c-path**                           | Host session-directory encoding replicated as one source of truth; `resolve` computes, `ensure` is the only writer (0700, idempotent)                                                                                                                                                                                                                                                                                        |
| L1    | **c-parse**                          | Multi-language syntax base on tree-sitter: language detection, normalized structure (symbol tree / section tree / command line), call-site and reference extraction                                                                                                                                                                                                                                                          |
| L2    | **c-memory**                         | Four-level memory: G / P / S persisted in SQLite (survives restart) plus a C-level retain slot (in-process, survives compaction and turns)                                                                                                                                                                                                                                                                                   |
| L2    | **c-tool**                           | Unified tool registration (short description plus a permissive placeholder on the model side; full text and schema kept in a catalog) with `c_tool_query` revelation; the tool list freezes before the first message                                                                                                                                                                                                         |
| L2    | **c-spawn**                          | Launches and stops resident out-of-process sessions through herdr, with readiness signalled by `cSync.report`; the model surface only exposes `coagent`                                                                                                                                                                                                                                                                      |
| L3    | **c-channel**                        | Message send / receive / lookup between sessions; each package polls its own inbox in the background — no push, no wake                                                                                                                                                                                                                                                                                                      |
| L3    | **c-guide**                          | Injects configured text when a session node's payload matches a string rule; duplicate hits in one turn merge into a single injection                                                                                                                                                                                                                                                                                        |
| L3    | **c-constrain**                      | Static interception rules (tool allow/deny list plus a fixed hint) enforced in c-boundary's pre-execution chain                                                                                                                                                                                                                                                                                                              |
| L3    | **c-push**                           | Autonomous advance: on turn end and on timer expiry it asks the upper layer whether to inject, then injects; `advance` / `pause` switch the state                                                                                                                                                                                                                                                                            |
| L3    | **c-run**                            | Execution base for bash and other interpreters (interpreter resolution, syntax check, approval mode, output spill); one shot, no state kept                                                                                                                                                                                                                                                                                  |
| L4    | **c-flow**                           | Flow engine: task tree (goal / execution plan / acceptance command / acceptance criteria / execution backend), automatic acceptance, change log and rollback; fixed modes register through its service surface                                                                                                                                                                                                               |
| L5    | **c-flow-plan**                      | Three-stage fixed mode (plan / execute / accept, mode name `plan`)                                                                                                                                                                                                                                                                                                                                                           |
| L5    | **c-flow-pipeline8**                 | Eight-stage fixed mode (goal / research / decision / planning / tasks / execute / accept / wrap-up, mode name `pipeline8`)                                                                                                                                                                                                                                                                                                   |
| L6    | **c-file**                           | File semantics: structure, search and reference tools on top of c-parse (host `read` / `edit` stay unwrapped, so plain reads and edits keep the host names and behaviour)                                                                                                                                                                                                                                                    |
| L6    | **c-group**                          | Multi-agent group orchestration in one tool: create, add member, connect, instruct with wait, broadcast, settle, remove, close                                                                                                                                                                                                                                                                                               |
| L7    | **auto-approve**                     | Approval-chain auto-adjudication: automatic adjudication on `approval/request` in priority order (explicit deny / same-session fingerprint / human-approval learning / read-only tools / path and command allowlists / sandbox-escalation allowlist / LLM gray-zone review), audit dual-write, `/autoapprove` command and `autoApprove` service surface; auto-allow is not sandbox allow                                     |

Every package's `package.json` carries the `dsh.bundle` integration contract along with a `cordis.patch.yml`; see each package's `README.md` for feature details and `docs/PACKAGES.md` for the full catalog.

## Directory layout

```
dsh-toolset/
├── TUI/                        # terminal UI package (render layer, layout pipeline, state layer, host adapters)
├── c-sync/ c-boundary/ ...     # 20 plugin packages, one directory each (see docs/PACKAGES.md)
├── profiles/                   # profile config examples (example: manifest + user-layer patch + pnpm config)
├── scripts/                    # install.sh (one-shot install); test scheduler; pkg-order.sh (topological build order)
├── e2e/                        # real-host end-to-end cases (subprocess-based, see e2e/README.md)
├── docs/                       # backlog, change flows, development guide, package catalog, host notes
├── docs/new-generation/        # new-generation plan of record (requirements + interfaces/batches)
├── archive/                    # archived completed task lists and historical research
├── AGENTS.md                   # collaboration rules for agents
└── package.json                # root scripts delegating check / build / test to all subpackages
```

## Quick start (build and test)

The repository root `package.json` delegates to all subpackages:

```sh
pnpm run check   # type-check all subpackages (tsc --noEmit; same parallel scheduler as test)
pnpm run build   # compile all subpackages to dist/ (parallel; topological waves via scripts/pkg-order.sh)
pnpm run test    # run all subpackage tests in parallel (scripts/test-parallel.sh; Node 26 baseline, also runs on Node 24.16, see docs/DEVELOPMENT.md)
pnpm run test:tui          # TUI single-package test shortcut
pnpm run check:docs        # document and comment standard check
sh scripts/run-new-gen.sh  # manual acceptance: start the TUI in a temporary DSH_HOME + temp profile
```

Build order is derived from each package's `package.json` `@dsh-toolset/*` dependencies (`scripts/pkg-order.sh`, shared by the test scheduler and the installer); the package roster itself is maintained explicitly in `scripts/test-parallel.sh` (`default_pkgs`) and `scripts/install.sh` (`canonical_pkgs`). Inside a single subpackage you can run its own `pnpm run check / build / test` directly. For command details and parallel scheduling flags, see `docs/DEVELOPMENT.md`.

## Wiring into a DSH profile

One-shot install on a new machine (install dsh → build all plugins → create a profile mounting 21 packages):

```sh
git clone <this repo> && cd dsh-toolset
scripts/install.sh                 # profile name defaults to fff; also creates fff-test
scripts/install.sh --help          # --profile/--profile-test/--no-test-profile/--mode/--plugins/--dsh-version/--skip-dsh/--skip-build/--force/--sync/--dry-run/--skip-verify
```

Requires Node `^24.22.3 || >=26.13.1` (same as the bundled dsh `0.3.0-rc.4`); `scripts/install.sh` defaults to `--dsh-version 0.3.0-rc.4` and exits early on older Node versions.

All 21 packages are in place, so the default (`--plugins all`) is usable; `--plugins <列表>` still selects a subset for partial installs.

One run produces **two** profiles that differ only in how plugins are linked:

| profile      | dependency       | picks up repo changes                               | use                               |
| ------------ | ---------------- | --------------------------------------------------- | --------------------------------- |
| `fff` (main) | `file:` snapshot | no; rerun `scripts/install.sh --profile fff --sync` | running sessions, acceptance runs |
| `fff-test`   | `link:` symlink  | immediately after `pnpm run build`                  | live development in a new window  |

The main profile is installed as a real copy: pnpm hard-links `file:` directory dependencies, so the script copies each plugin once more to break those links. The companion profile reuses the main profile's finished bundles, `cordis.patch.yml` and `pnpm-workspace.yaml` with dependency values rewritten to `link:`. The script is idempotent: existing config files are kept unless `--force` is given, and it writes (plus a `.bak.<timestamp>` backup) only when the content actually differs.

`profiles/example/` is a ready-to-copy three-file profile example (manifest + user-layer patch + pnpm config); it demonstrates both dialects — `- id:` overriding and `- insert:` adding. For deployment steps and boundaries, see `profiles/README.md`.

### Agent-side composition (no preset)

This project uses the TUI only, and the agent side comes from the profile's global composition (`dsh-base` + this project's bundles + `cordis.patch.yml`). **No agent preset is configured or loaded**: in the official design the TUI is "a single composition surface without a preset", so `/preset` reporting that the agent preset service is unavailable is expected. See `docs/host/AGENT-COMPOSITION.md` for the official basis.

## Documentation

This is the only index (`AGENTS.md` does not repeat the list); each maintained document opens with three lines stating "what it owns / what it does not own / when it expires".

Two change flows: `docs/WORKFLOW-STANDARD.md` (standard) and `docs/WORKFLOW-FAST.md` (small changes), with the short form in `AGENTS.md`.

**Project-level (`docs/`)**

- `docs/new-generation/PACKAGES.md` — new-generation requirements: package boundaries, technical approach and interfaces (historical 21-package plan; current 21-package catalog in `docs/PACKAGES.md`).
- `docs/new-generation/IMPLEMENTATION.md` — new-generation interfaces and batches: layering, batches, per-package contracts, risks and acceptance.
- `docs/ROADMAP.md` — future development directions and completion criteria.
- `docs/BACKLOG.md` — actionable items: cross-package features and defects (P0/P1/P2) + milestones + plugin roadmap.
- `docs/WORKFLOW-STANDARD.md` / `docs/WORKFLOW-FAST.md` — content change policy · standard / fast flow.
- `docs/GLOSSARY.md` — terminology: choices and replacement tables (packages / plugins, tracking documents, symbols, UI names).
- `docs/DEVELOPMENT.md` — agent-facing development guide: full command list, one-shot install, building and deploying to profiles.
- `docs/PACKAGES.md` — package catalog: one-line responsibility for all 21 packages, the TUI directory layout and the `DESIGN.md` policy.
- `docs/implementation/`, `docs/archived/` — tracking documents for cross-package items (in-progress documents go under `docs/implementation/`, created when a task starts; closed ones are archived in `docs/archived/`), plus the previous generation's snapshots and historical material (status table, reuse audit, roadmap progress, backlog index) kept for reference only.

**Host surface (`docs/host/`, outside the change process — always re-check after a host upgrade)**

The home for official interface study notes and upgrade documents.

- `docs/host/DSH-CTX-API.md` — host ctx interface study notes (cross-plugin contract, read-only reference).
- `docs/host/HOST-PACKAGES.md` — dictionary of official host packages and services (generated; regenerate after a host upgrade).
- `docs/host/HOST-UPGRADE-0.3.0-rc.4.md` — current upgrade comparison and implementation status.
- `docs/host/AGENT-COMPOSITION.md` — current agent-side composition and its official basis.

**Module-level (package root and `TUI/docs/`)**

- `TUI/README.md`, `<package>/README.md` — module entry points: usage, configuration, contracts, boundaries.
- `<package>/DESIGN.md` — architecture design and mechanism tradeoffs (heavy packages; see `docs/PACKAGES.md`); TUI's is `TUI/docs/DESIGN.md`, and its rendering/wrapping algorithms are in `TUI/docs/SPEC.md`.
- `<package>/PLAN.md`, `<package>/TASKS.md` — per-package development plan and mechanically verifiable task list (written per batch).

**Collaboration and history**

- `AGENTS.md` — agent-facing collaboration rules (language, symbols, formatting, change process, structural pointers, Git).
- Root `archive/` — root-level history; module history goes into `<module>/docs/archived/`.
- `docs/archived/2026-12-15-agent-architecture-analogy-old-gen-snapshot.md` — architecture discussion from the previous 41-package generation (historical reference).
- No `CHANGELOG.md` is maintained: change records live in `git log` (Conventional Commits) and `docs/host/HOST-UPGRADE-*.md`.
