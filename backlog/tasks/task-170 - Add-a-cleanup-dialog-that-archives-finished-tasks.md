---
id: TASK-170
title: Add a cleanup dialog that archives finished tasks
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-13T16:46:00Z'
labels: []
dependencies:
  - TASK-167.4
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.57.0
  - TASK-167.3
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up deferred in TASK-167.3. Upstream's web UI has a cleanup dialog that archives tasks in the final status, and v1.57 (74be6128) let it clean up finished tasks of any age, not only older ones.

Research upstream first (AGENTS.md behavior alignment policy): at the `v1.57.4` tag, `src/web/components/CleanupModal.tsx`, `src/utils/cleanup-age.ts` and the cleanup command in `src/cli.ts` for the age choices, which tasks qualify (final configured status, TASK-167.4), preview and confirmation, and how subtasks are handled. Archiving must use the extension's existing archive flow (TASK-167.1 semantics: IDs kept, links kept).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A cleanup action (command and Tasks view entry point) lists tasks in the final configured status that match the chosen age, as upstream does, before archiving
- [ ] #2 Confirming re-checks each listed task as upstream's archiveTerminalStatusTasks does (v1.57.4 src/core/backlog.ts around 4110-4163), archives those still on the board in the final status through the existing archive flow, and reports any that left the final status or the board since the preview
- [ ] #3 Age choices, including 'any age', match upstream
- [ ] #4 Unit tests cover which tasks qualify and a stale preview (a listed task reopened before confirming is not archived); Playwright tests cover the dialog; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
