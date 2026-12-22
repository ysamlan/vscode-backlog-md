---
id: TASK-184.17
title: Keep nested tasks visible across List, Kanban and task detail
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:08:19Z'
updated_date: '2026-12-22T18:24:42Z'
field_updated_at:
  status: '2026-12-22T18:24:42.737Z'
  assignee: '2026-12-22T18:08:11.760Z'
  content: '2026-12-22T18:24:42.737Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-subtasks.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/web/lib/task-nesting.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-sorting.ts
modified_files:
  - e2e/task-detail.spec.ts
  - e2e/tasks.spec.ts
  - src/core/BacklogParser.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TaskPreviewViewProvider.ts
  - src/providers/TasksController.ts
  - src/test/cdp/cross-view.test.ts
  - src/test/unit/TaskPreviewViewProvider.test.ts
  - src/test/unit/TasksViewProvider.test.ts
  - src/webview/components/kanban/KanbanBoard.svelte
  - src/webview/components/kanban/KanbanColumn.svelte
  - src/webview/components/kanban/MilestoneSection.svelte
  - src/webview/components/list/ListView.svelte
  - src/webview/components/shared/TaskCard.svelte
  - src/webview/components/task-detail/SubtasksSection.svelte
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/components/tasks/Tasks.svelte
  - src/webview/lib/types.ts
  - src/webview/styles.css
  - src/core/taskHierarchy.ts
  - src/test/unit/taskHierarchy.test.ts
  - src/webview/components/shared/SubtaskToggle.svelte
parent_task_id: TASK-184
priority: medium
type: feature
workflow_history:
  - at: '2026-12-22T14:08:19Z'
    status: To Do
  - at: '2026-12-22T18:08:11Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T18:24:42Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
ListView inserts one level of children, KanbanBoard filters out every child, and task detail shows direct children. Upstream BACK-222 and BACK-1077 handle arbitrary depth, including a child whose parent is in another status.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Build a shared hierarchy from canonical parent_task_id values. Support grandchildren and deeper levels. Use direct-child progress with the configured final status and stable numeric order.
- [x] #2 Expand or collapse levels independently. Filters reveal matching descendants. Show an accessible root for missing parents, cross-column children and cycles. No duplicate or unreachable rows within a group.
- [x] #3 Preserve board manual ordering and status changes for nested tasks. Opening, dragging or filtering a child must target its own ID. Keep 1.x tasks usable.
- [x] #4 Unit tests cover hierarchy and cycles. Playwright covers filters, keyboard use and drag. Verify on-disk ordering and selection across views with CDP.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Build one canonical, cycle-safe hierarchy for task detail, list and board. Count direct children, reveal matches with filtered parents, keep out-of-column children accessible and preserve drag order within a group. Test numeric ordering, keyboard expansion, filtering, selection and on-disk moves in VS Code. Run full CI and independent review.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Addressed independent review of root drag order, filtered keyboard navigation, cross-milestone drops and 1.x preview behavior. Re-review clear. Local CI passed with 1575 unit, 335 Playwright, 20 CDP and 4 extension smoke tests. Lint, types, doctor and the VS Code Showboat demo passed. Clear Needs feedback to drag. Drops preserve the milestone and parent.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Use canonical parent IDs to expand nested tasks, show direct child progress and keep matches and cross-column children reachable. Changing a child’s status or order keeps its parent link. Preserve legacy preview links.
<!-- SECTION:FINAL_SUMMARY:END -->
