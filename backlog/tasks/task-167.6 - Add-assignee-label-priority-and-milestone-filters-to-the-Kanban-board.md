---
id: TASK-167.6
title: Add assignee, label, priority and milestone filters to the Kanban board
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
labels: []
dependencies:
  - TASK-167.4
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.45.0
parent_task_id: TASK-167
priority: medium
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream's web board gained filters in v1.45 (83ff6210, 2fb732cc, 38ae38c5): assignee, labels (multi-select dropdown shared with the task list), priority and milestone, with board and task-list filters aligned to the same semantics. Today only the extension's list view has filters (milestone, label, priority); the Kanban board has none.

Research upstream first (AGENTS.md behavior alignment policy): compare against the `v1.57.4` tag, e.g. `git show v1.57.4:src/web/components/Board.tsx`, `src/web/components/BoardPage.tsx`, `src/web/components/LabelFilterDropdown.tsx`, `src/web/components/TaskList.tsx`. Reuse or share the list view's existing filter state and controls rather than building a second set.

Priority options must come from the configured priorities (TASK-167.4).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The Kanban board has assignee, label (multi-select), priority and milestone filters whose matching rules match upstream's board and the extension's list view
- [ ] #2 Priority choices come from config priorities (TASK-167.4)
- [ ] #3 Filters combine, show an active state, and can be cleared in one action
- [ ] #4 Drag-and-drop between and within columns still works and computes ordinals correctly while filters hide cards
- [ ] #5 Filter choices persist across view switches the same way the list view's filters do
- [ ] #6 Playwright tests cover each filter and drag-and-drop with a filter active; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
