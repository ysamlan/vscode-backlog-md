# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and (from v0.3.7 onward) this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

This version supports **Backlog.md 1.x and 2.x**, tested against 1.57.4 and 2.0.5. Opening a project never upgrades it. See the [optional upgrade steps](https://github.com/ysamlan/vscode-backlog-md#upgrading-a-1x-project-by-choice) before running a 2.x CLI on 1.x files.

### Added

- Switch between the root and configured child projects in trusted 2.x workspaces. Initialize new 2.x projects with Git or in filesystem-only mode. The 1.x setup option remains available.
- Ask and answer task questions in 2.x. Filter Kanban and List by **Needs feedback** and jump to the latest unanswered question.
- Browse ordinary Markdown in 2.x Docs. Follow governing decisions, related records, source answers and replacement decisions. Browsing leaves files without IDs untouched.
- Expand multiple levels of subtasks in Kanban, List and task detail. Find matching descendants even when a parent is filtered out or in another column.

### Changed

- In 2.x, archiving a task in the final status sends it to **Completed**. Other tasks go to **Archived**. Both histories support restore. Deleting completed work takes an extra confirmation.
- 2.x edits record field timestamps and workflow changes, preserve Q&A and retarget task links when moving drafts. Review unchecked acceptance criteria before finishing and confirm reassignment of claimed work.
- In 2.x, check file revisions and conflicting IDs before saving, coordinate writes with the CLI and resolve task fields across Git branches and worktrees. Foreign content stays read-only.
- Agent setup shows the CLI and its effects before running. Backlog.md 2.x uses CLI instructions and has retired its MCP server.

## [0.4.0] - 2026-12-14

This release brings the extension in line with upstream [Backlog.md](https://github.com/MrLesk/Backlog.md) v1.57.4, so the extension, the CLI, the MCP server and the web UI read and write the same files the same way. It changes how tasks leave the board: **Complete is gone, and Archive replaces it**, as in upstream.

### Added

- **Tasks board in an editor tab** — Open the Kanban/List board as a full-width editor tab, beside the sidebar board (new view-title button and `Backlog: Open Board in Editor Tab` command). Both boards stay in sync and keep their own view mode and filters. Clicking a task in the editor-tab board opens its details in a tab next to it. ([#32](https://github.com/ysamlan/vscode-backlog-md/pull/32), closes [#28](https://github.com/ysamlan/vscode-backlog-md/issues/28))
- **Upstream v1.57.4 task fields** — `due_date`, `modified_files`, `type` and `project` are read and kept in upstream's field order on save (not shown in the UI yet). ([#39](https://github.com/ysamlan/vscode-backlog-md/pull/39))
- **Configured priorities** — Priority menus, filters, sorting and the dashboard follow the `priorities` list in `config.yml` (default High, Medium, Low), so a `critical` priority is no longer dropped. ([#41](https://github.com/ysamlan/vscode-backlog-md/pull/41))
- **Task comments and decision section markers** — Task `## Comments` blocks (upstream v1.46+) are kept byte-for-byte on save, and a heading inside a comment is no longer mistaken for a task section (comments aren't shown in the UI yet). Decision `<!-- SECTION:… -->` markers (v1.56+) are read and written, and a decision's `updated_date` and `superseded_by` are kept. ([#42](https://github.com/ysamlan/vscode-backlog-md/pull/42))

### Changed

- **Archive replaces Complete** — As in upstream v1.54+, Archive is the only way off the board. Archived tasks keep their ID and every link other tasks hold to them, and are read-only until restored. Drafts archive to `archive/drafts/`. Existing `completed/` files are read as archived; nothing writes there any more. ([#38](https://github.com/ysamlan/vscode-backlog-md/pull/38))
- **Delete is for archived tasks only** — Archive a task first, then delete it permanently. Delete and Demote remove links to the freed ID from other tasks, and Delete refuses a task that others name as their parent. ([#38](https://github.com/ysamlan/vscode-backlog-md/pull/38))
- **IDs are never reused** — New task, draft, document and decision IDs skip IDs held by archived files. ([#38](https://github.com/ysamlan/vscode-backlog-md/pull/38))
- **The last configured status is "done"** — Only the final status in `config.yml` counts as done (milestone progress, dashboard counts, dependency readiness, the newest-first column). Statuses are kept as written instead of being rewritten to `Done`; a status the config doesn't list gets its own column. An archived dependency counts as met only in the final status. ([#41](https://github.com/ysamlan/vscode-backlog-md/pull/41), [#38](https://github.com/ysamlan/vscode-backlog-md/pull/38))
- **Upstream v1.57.4 file format** — Timestamps are written as quoted UTC (`'2026-11-20T23:18:43Z'`), and older values are rewritten on the next save. New records get `created_date` only, and `updated_date` changes only when something really changed. Files written by upstream round-trip byte-for-byte. ([#39](https://github.com/ysamlan/vscode-backlog-md/pull/39))
- **Body sections are found as upstream finds them** — Task sections, checklists, decision sections and milestone descriptions are read and edited with upstream's rules, quirks included, so an edit replaces exactly the text the panel showed. Only full titles are sections (`## Plan` and `## Notes` are not), checklist items must be written `- [ ] ` or `- [x] `, and a checklist item is identified by its position. Edits upstream would refuse, or that wouldn't read back as shown, are refused with upstream's messages. ([#43](https://github.com/ysamlan/vscode-backlog-md/pull/43), [#44](https://github.com/ysamlan/vscode-backlog-md/pull/44), [#45](https://github.com/ysamlan/vscode-backlog-md/pull/45), [#46](https://github.com/ysamlan/vscode-backlog-md/pull/46), [#47](https://github.com/ysamlan/vscode-backlog-md/pull/47), [#49](https://github.com/ysamlan/vscode-backlog-md/pull/49))
- **Done column order** — Sorted by ordinal, then most recently changed, so drags within Done stick. ([#39](https://github.com/ysamlan/vscode-backlog-md/pull/39))

### Fixed

- **Markdown images** render in task, document and decision views. Paths resolve relative to the file, and `assets/` paths resolve to `backlog/assets`, as in upstream. Webviews no longer reload while you work in them. ([#36](https://github.com/ysamlan/vscode-backlog-md/pull/36))
- **Checklist toggles** flip only the item clicked. Before, toggling `#1` flipped every item written `#1`, and items without `#N` couldn't be toggled. A click on a list that changed on disk is refused instead of hitting another item. ([#46](https://github.com/ysamlan/vscode-backlog-md/pull/46))
- **Editing a section that holds a `##` heading** — Escape and typo fixes after an autosave are no longer refused. ([#48](https://github.com/ysamlan/vscode-backlog-md/pull/48))
- **Dates** — Date-only values no longer show as the previous day west of UTC. ([#39](https://github.com/ysamlan/vscode-backlog-md/pull/39))
- A `default_assignee` given as a list now gives new tasks a flat assignee list, and quotes inside a task's `onStatusChange` command survive a save. ([#38](https://github.com/ysamlan/vscode-backlog-md/pull/38), [#39](https://github.com/ysamlan/vscode-backlog-md/pull/39))

### Internal

- Toolchain refresh: Vite 8, Vitest 5, TypeScript 6, current GitHub Actions, and vendored agent skills with `bun run update:skills`. `tiny-markdown-editor` is pinned at 0.2.28, because 0.2.35 flips checkboxes when you place the caret. ([#37](https://github.com/ysamlan/vscode-backlog-md/pull/37))
- New runtime dependency `mdast-util-from-markdown`, pinned to upstream's version. ([#45](https://github.com/ysamlan/vscode-backlog-md/pull/45))
- The test workspace has decisions and a document, and CDP tests provision VS Code on macOS. ([#32](https://github.com/ysamlan/vscode-backlog-md/pull/32), [#50](https://github.com/ysamlan/vscode-backlog-md/pull/50))

## [0.3.9] - 2026-06-18

### Added

- **Acceptance Criteria & Definition of Done in the preview panel** — The Kanban/List preview panel now renders a task's Acceptance Criteria and Definition of Done as interactive checklists. Toggling a checkbox writes the change straight to the task file; read-only views stay read-only. Toggles match by section and index (so a same-numbered item in the other checklist is never affected) and target the originating task (no wrong-task mutation when clicking a stale checkbox after switching selection). ([#31](https://github.com/ysamlan/vscode-backlog-md/pull/31))

### Fixed

- Removed the broken `img.shields.io/visual-studio-marketplace` badge from the README — shields.io [retired the entire `visual-studio-marketplace` service in April 2026](https://github.com/badges/shields/issues/11796), so every variant rendered as "retired badge". The Open VSX badge remains and tracks the same release cadence. ([#26](https://github.com/ysamlan/vscode-backlog-md/pull/26))

## [0.3.8] - 2026-04-22

### Added

- **Clickable workspace links in markdown** — Relative links inside rendered task descriptions and document/decision panes (e.g. `[gitlab.py](src/autochecker/gitlab.py)` or `src/foo.ts#L10-L20`) now open the target file in a real editor tab and jump to the line range, instead of toggling edit mode or navigating the webview to a bogus localhost URL. ([#14](https://github.com/ysamlan/vscode-backlog-md/pull/14))
- **Link tooltips** — Hover any link inside a rendered markdown section to see its target URL. ([#14](https://github.com/ysamlan/vscode-backlog-md/pull/14))

### Changed

- **Canonical upstream frontmatter on every save** — Task files now round-trip byte-for-byte with the Backlog.md CLI: single-quoted dates, block-style arrays, canonical field order, and optional empty arrays omitted. Eliminates diff churn when the same task is edited through this extension and the CLI. ([#15](https://github.com/ysamlan/vscode-backlog-md/pull/15))

### Fixed

- **Tasks and Details view icons** render correctly when VS Code promotes them to their own activity-bar slot (previously a fallback icon appeared). ([#24](https://github.com/ysamlan/vscode-backlog-md/pull/24))
- Cleaned up `package.json` schema warnings (redundant `onCommand:backlog.init` activation event) and quieted the vite chunk-size warning for the lazy-loaded `mermaid.core` bundle. ([#24](https://github.com/ysamlan/vscode-backlog-md/pull/24))

### Internal

- Releases are now driven by [release-it](https://github.com/release-it/release-it) + `@release-it/keep-a-changelog`: `bun run release` locally bumps the version, promotes the `[Unreleased]` section, commits, tags, and pushes. The GitHub Actions workflow is now tag-triggered and creates the release with the `.vsix` attached in one step (fixing the "Cannot upload assets to an immutable release" failure).
- Unified `bun run ci` preflight mirroring the GitHub Actions pipeline end-to-end; new depcheck + license-drift gates, plus a Husky pre-push hook. ([#21](https://github.com/ysamlan/vscode-backlog-md/pull/21))
- Project-local `visual-proof` skill and a hardened CDP launcher that auto-refreshes the cached VS Code binary when it falls below the extension's engine floor. ([#20](https://github.com/ysamlan/vscode-backlog-md/pull/20))
- License-generation fixes (regenerate in a clean tmp dir to avoid stale transitive copies) and dependency refreshes. ([#18](https://github.com/ysamlan/vscode-backlog-md/pull/18), [#23](https://github.com/ysamlan/vscode-backlog-md/pull/23))
- GitHub Actions bumps, non-bun lockfiles added to `.gitignore`, CONTRIBUTING docs for installing a local `.vsix`, and task/PR mapping guidance for agents. ([#16](https://github.com/ysamlan/vscode-backlog-md/pull/16), [#17](https://github.com/ysamlan/vscode-backlog-md/pull/17), [#19](https://github.com/ysamlan/vscode-backlog-md/pull/19), [#22](https://github.com/ysamlan/vscode-backlog-md/pull/22))

<!-- Entries below this line pre-date the Keep-a-Changelog migration and use
     the legacy rhysd/changelog-from-release format. -->

<a id="v0.3.6"></a>

# [v0.3.6](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.3.6) - 2026-03-25

## What's Changed

- Support .backlog/, root backlog.config.yml, and custom backlog dirs by [@ysamlan](https://github.com/ysamlan) in [#12](https://github.com/ysamlan/vscode-backlog-md/pull/12) (see [MrLesk/Backlog.md#563](https://github.com/MrLesk/Backlog.md/pull/563))
- align filters left so they don't look janky at narrow widths

**Full Changelog**: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.5...v0.3.6

[Changes][v0.3.6]

<a id="v0.3.5"></a>

# [v0.3.5](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.3.5) - 2026-02-26

A few bugfixes and several changes to align better with upstream backlog.md behavior.

### Added

- Priority filter in list view.
- Better cross-branch task-state filtering across tasks, drafts, completed, and archive/
  tasks.

### Changed

- Aligned parser/writer and task views with upstream Backlog.md behavior (status
  handling, sorting, ordering, and compatibility details).
- Preserved source line endings (CRLF/LF) during task rewrites.

### Fixed

- Cross-branch views no longer show completed/archived tasks as live.
- Filtered list no longer mis-renders subtasks under unrelated parents (new ghost parent row
  behavior).
- Kanban/list sorting and grouping edge cases (priority tiebreaking, done-column recency
  sort, case-insensitive status matching, uncategorized milestone ordering).

### Model-only (no UI)

- Upstream parity for Task → draft demotion, status-change callbacks, Document/Decision CRUD and extended milestone lifecycle operations.

**Full Changelog**: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.4...v0.3.5

[Changes][v0.3.5]

<a id="v0.3.4"></a>

# [v0.3.4](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.3.4) - 2026-02-23

## Features

- add 'x' buttons to remove dependencies in edit view

## Bugfixes

- release workflow fixes for openvsx publishing by [@ysamlan](https://github.com/ysamlan) in [#5](https://github.com/ysamlan/vscode-backlog-md/pull/5)
- fix positioning of autocomplete dropdowns for labels etc. with new styled input

**Full Changelog**: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.3...v0.3.4

[Changes][v0.3.4]

<a id="v0.3.3"></a>

# [v0.3.3](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.3.3) - 2026-02-23

## New Features

- Add Implementation Plan, Notes, and Final Summary sections by [@ysamlan](https://github.com/ysamlan) in [#2](https://github.com/ysamlan/vscode-backlog-md/pull/2)
- Add double-click on task cards to open full edit view by [@ysamlan](https://github.com/ysamlan) in [#3](https://github.com/ysamlan/vscode-backlog-md/pull/3)

## Bug Fixes

- Fix issues with headers at end of markdown fields being swallowed by the editor on save
- Fix bullet list / numbered list display in Markdown previews
- Fix e2e test and release issue with dependency on npm dependency checks (unnecessary for us as a `bun` shop)

**Full Changelog**: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.2...v0.3.3

[Changes][v0.3.3]

<a id="v0.3.2"></a>

# [v0.3.2](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.3.2) - 2026-02-23

### Features

- First-class Milestones
  - Milestones are now sourced from backlog/milestones/ files, matching new upstream Backlog.md behavior
  - Empty milestones are visible in the kanban "By Milestone" view so you can see your full roadmap
  - New command: Backlog: Create Milestone in the command palette (accessible from the Kanban by-epic and task edit views too)

### Bugfixes

- Archiving a task now automatically removes its ID from other tasks' dependencies and references (matching upstream)

**Full Changelog**: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.1...v0.3.2

[Changes][v0.3.2]

<a id="v0.3.1"></a>

# [v0.3.1](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.3.1) - 2026-02-16

### What's New

- Search now also searches task IDs

### Bug Fixes

- Fix task preview panel not auto-refreshing on task file changes

**Full Changelog**: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.0...v0.3.1

[Changes][v0.3.1]

<a id="v0.3.0"></a>

# [v0.3.0](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.3.0) - 2026-02-16

### What's New

- Markdown editor for descriptions — Task descriptions now use a rich inline markdown editor with toolbar support for bold, italic, headers, lists, checklists, code blocks, and links. Click to edit, Escape to revert.
- Structured checklist editing for Acceptance Criteria and Definition of Done now use inline item editing with add, edit, and delete per item.

### Bug Fixes

- Fixed parser stripping blank lines between paragraphs in task body sections.

**Full Changelog**: https://github.com/ysamlan/vscode-backlog-md/compare/0.2.3...v0.3.0

[Changes][v0.3.0]

<a id="0.2.3"></a>

# [v0.2.3](https://github.com/ysamlan/vscode-backlog-md/releases/tag/0.2.3) - 2026-02-13

### Added

- Editable dependency linking in Task Detail: you can now add/edit task dependencies directly from the
  task detail view.

### Fixed

- Fixed a bug where switching tasks while editing the description would show a the previous task's description.
- Fixed a crash when viewing backlogs containing multiple files with the same IDs.

**Full Changelog**: https://github.com/ysamlan/vscode-backlog-md/compare/v0.2.2...0.2.3

[Changes][0.2.3]

<a id="v0.2.2"></a>

# [v0.2.2](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.2.2) - 2026-02-12

- Now available on https://open-vsx.org/extension/ysamlan/vscode-backlog-md for VSCodium and other compatible editors
- Fixed README images not rendering on the Open VSX listing
- Reduced extension package size by excluding screenshot assets from the .vsix

**Full Changelog**: https://github.com/ysamlan/vscode-backlog-md/compare/v0.2.0...v0.2.2

[Changes][v0.2.2]

<a id="v0.2.0"></a>

# [v0.2.0](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.2.0) - 2026-02-11

### New Features

- Multi-root workspace support — `Backlog: Select Backlog` command to switch between folders when using a workspace with multiple backlogs.
- Backlog init wizard — Initialize a new backlog/ folder directly from the extension.
- Backlog.md binary and agent integration setup — Banner/actions for installing backlog.md and for installing agent configs via `backlog init` if none is detected
- Mermaid diagram rendering from fenced mermaid code blocks (parity for existing backlog.md capabilities)

### Bug Fixes

- Checklist duplicate ID crash — Fixed a Svelte each_key_duplicate crash when checklist items lacked #N prefixes. Items now get sequential 1-based index IDs matching backlog.md behavior.

[Changes][v0.2.0]

<a id="v0.1.1"></a>

# [v0.1.1](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.1.1) - 2026-02-10

fix images not showing in vsix

[Changes][v0.1.1]

<a id="v0.1.0"></a>

# [v0.1.0](https://github.com/ysamlan/vscode-backlog-md/releases/tag/v0.1.0) - 2026-02-10

Initial public release.

[Changes][v0.1.0]

[Unreleased]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.6...HEAD
[v0.3.6]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.5...v0.3.6
[v0.3.5]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.4...v0.3.5
[v0.3.4]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.3...v0.3.4
[v0.3.3]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.2...v0.3.3
[v0.3.2]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.1...v0.3.2
[v0.3.1]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.0...v0.3.1
[v0.3.0]: https://github.com/ysamlan/vscode-backlog-md/compare/0.2.3...v0.3.0
[0.2.3]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.2.2...0.2.3
[v0.2.2]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.2.0...v0.2.2
[v0.2.0]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.1.1...v0.2.0
[v0.1.1]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.1.0...v0.1.1
[v0.1.0]: https://github.com/ysamlan/vscode-backlog-md/tree/v0.1.0

<!-- Older entries generated by https://github.com/rhysd/changelog-from-release v3.9.1 -->

[Unreleased]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.4.0...main
[0.4.0]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.9...v0.4.0
[0.3.9]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.8...v0.3.9
[0.3.8]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.6...v0.3.8
[0.3.7]: https://github.com/ysamlan/vscode-backlog-md/compare/v0.3.6...v0.3.7
