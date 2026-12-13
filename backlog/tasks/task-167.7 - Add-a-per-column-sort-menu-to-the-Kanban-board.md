---
id: TASK-167.7
title: Add a per-column sort menu to the Kanban board
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-13T16:46:00Z'
labels: []
dependencies:
  - TASK-167.4
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.51.0
parent_task_id: TASK-167
priority: medium
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream's web board columns have a sort menu (v1.57.4 `src/web/components/TaskColumn.tsx` around lines 340-368): Sort by Priority (v1.45 027f92c2), and Sort by Creation Date oldest first or newest first (v1.48 6226251e). Upstream offers no due-date sort. Choosing a sort rewrites the column's ordinals so the new order sticks, rather than being a view-only sort.

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/web/components/TaskColumn.tsx` and the server reorder endpoint it calls, to match which tasks get new ordinals, the spacing used, tie-breaking, and whether updated_date changes (the extension keeps updated_date on ordinal-only writes, as upstream v1.48+). Priority order comes from config priorities (TASK-167.4).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A Kanban column header shows a sort menu with upstream's three options (priority, creation date oldest first, creation date newest first; no due-date sort) only where upstream shows it (v1.57.4 TaskColumn.tsx: reordering enabled, at least two cards, none cross-branch)
- [ ] #2 Choosing a sort rewrites that column's ordinals as upstream does, so the order persists after refresh
- [ ] #3 Priority sort uses the configured priority order; tasks without a priority go where upstream puts them
- [ ] #4 Sorting a column does not change updated_date (ordinal-only write) and does not touch other columns
- [ ] #5 Read-only (cross-branch or archived) tasks are handled as upstream does or are excluded, with the choice documented
- [ ] #6 Unit tests for the ordinal computation and Playwright tests for the menu, including no menu on empty, single-card or cross-branch columns; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
