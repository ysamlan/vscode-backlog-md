---
id: TASK-184.4
title: Distinguish Completed from Archived and protect completed history
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:19Z'
updated_date: '2026-12-22T16:04:07Z'
field_updated_at:
  status: '2026-12-22T16:04:07.655Z'
  assignee: '2026-12-22T15:55:04.624Z'
  content: '2026-12-22T16:04:07.655Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/backlog.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/archived-task-move.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/test/cli-task-state.test.ts
modified_files:
  - e2e/task-detail.spec.ts
  - e2e/tasks.spec.ts
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/projectFormat.ts
  - src/core/types.ts
  - src/extension.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TasksController.ts
  - src/test/cdp/cross-view.test.ts
  - src/test/unit/TaskDetailProvider.test.ts
  - src/test/unit/projectFormat.test.ts
  - src/webview/components/list/ListView.svelte
  - src/webview/components/shared/TabBar.svelte
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/components/tasks/CompactTaskDetails.svelte
  - src/webview/components/tasks/Tasks.svelte
  - src/webview/lib/types.ts
  - src/core/taskLifecycle.ts
  - src/providers/taskDeletion.ts
  - src/test/unit/completedHistory.test.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:20Z'
    status: To Do
  - at: '2026-12-22T15:55:04Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T16:04:07Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogParser combines completed/ with archive/tasks/ and BacklogWriter.archiveTask always uses archive for tasks. With 2.x that misclassifies history and bypasses deletion protection. The board can still have a final-status column.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Model board, completed and archived separately for 2.x. A status change alone leaves the task on the board. Archiving routes the configured final status to completed/ and unfinished tasks to archive/tasks/. Preserve draft handling.
- [x] #2 Users can browse and restore both read-only histories with distinct counts. Recheck state and destination before moving. Preserve IDs, dependency lookup and links without overwriting collisions.
- [x] #3 Deleting completed history requires explicit additional confirmation even if the file moved since selection. Cancellation, conflicting IDs and stale views leave files untouched.
- [x] #4 Keep 1.x archive and legacy completed behavior. Cover custom final statuses, duplicate IDs and moves with unit, Playwright and disk-backed CDP tests.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Separate Completed from Archived in 2.x lists, counts, detail and dependency reads. Keep 1.x history behavior. Test moves under locks, stale sources and destinations, draft handling and extra confirmation for deleting completed work. Exercise custom statuses in disposable Git/CLI fixtures, Playwright and real VS Code, then review and run CI.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Review cleared stale panel handling across switches, unmarked final records, hidden filters and bare draft dependencies. Full local CI passed, including 316 Playwright, 14 CDP and 4 extension smoke tests. The final 1,438 unit tests, lint, typecheck, doctor and affected UI tests passed. A released task moved to completed/ and back byte-for-byte in VS Code with CLI verification. Linked delete stays guarded until TASK-184.5 provides link cleanup.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Route final-status archives to completed/ and other archives to archive/. Restore without replacing existing files. Bind deletion confirmation to the selected file, requiring a second confirmation for completed history. Keep legacy 1.x classification.
<!-- SECTION:FINAL_SUMMARY:END -->
