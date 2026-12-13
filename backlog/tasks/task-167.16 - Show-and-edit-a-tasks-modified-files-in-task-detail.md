---
id: TASK-167.16
title: Show and edit a task's modified files in task detail
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.51.0
parent_task_id: TASK-167
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream v1.51 (d0d41ccf) shows and edits `modified_files` (project-relative paths, mostly filled in by agents) in the web task details modal. The extension reads and writes the field (TASK-167.2) but does not show it.

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/web/components/TaskDetailsModal.tsx` for display and editing rules (validation, normalization of paths). Clicking a path should reuse the extension's existing workspace-file opener (`openWorkspaceFile`), which already guards against paths outside the workspace.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Task detail shows a Modified Files section listing modified_files when present; clicking a path opens the file in an editor
- [ ] #2 Paths can be added and removed as upstream allows, written in upstream's format
- [ ] #3 Paths outside the workspace or missing files are handled safely (no open outside the workspace, clear message when missing)
- [ ] #4 Archived and cross-branch tasks show the list read-only
- [ ] #5 Unit and Playwright tests cover display, opening, editing and read-only states; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
