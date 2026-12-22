---
id: TASK-184.17
title: Keep nested tasks visible across List, Kanban and task detail
status: To Do
assignee: []
created_date: '2026-12-22T14:08:19Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-subtasks.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/web/lib/task-nesting.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-sorting.ts
parent_task_id: TASK-184
priority: medium
type: feature
workflow_history:
  - at: '2026-12-22T14:08:19Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
ListView inserts one level of children, KanbanBoard filters out every child, and task detail shows direct children. Upstream BACK-222 and BACK-1077 handle arbitrary depth, including a child whose parent is in another status.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Build a shared hierarchy from canonical parent_task_id values. Support grandchildren and deeper levels. Use direct-child progress with the configured final status and stable numeric order.
- [ ] #2 Expand or collapse levels independently. Filters reveal matching descendants. Show an accessible root for missing parents, cross-column children and cycles. No duplicate or unreachable rows within a group.
- [ ] #3 Preserve board manual ordering and status changes for nested tasks. Opening, dragging or filtering a child must target its own ID. Keep 1.x tasks usable.
- [ ] #4 Unit tests cover hierarchy and cycles. Playwright covers filters, keyboard use and drag. Verify on-disk ordering and selection across views with CDP.
<!-- AC:END -->
