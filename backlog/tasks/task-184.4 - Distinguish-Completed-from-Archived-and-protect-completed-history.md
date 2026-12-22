---
id: TASK-184.4
title: Distinguish Completed from Archived and protect completed history
status: To Do
assignee: []
created_date: '2026-12-22T14:07:19Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/backlog.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/archived-task-move.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/test/cli-task-state.test.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:20Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogParser combines completed/ with archive/tasks/ and BacklogWriter.archiveTask always uses archive for tasks. With 2.x that misclassifies history and bypasses deletion protection. The board can still have a final-status column.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Model board, completed and archived separately for 2.x. A status change alone leaves the task on the board. Archiving routes the configured final status to completed/ and unfinished tasks to archive/tasks/. Preserve draft handling.
- [ ] #2 Users can browse and restore both read-only histories with distinct counts. Recheck state and destination before moving. Preserve IDs, dependency lookup and links without overwriting collisions.
- [ ] #3 Deleting completed history requires explicit additional confirmation even if the file moved since selection. Cancellation, conflicting IDs and stale views leave files untouched.
- [ ] #4 Keep 1.x archive and legacy completed behavior. Cover custom final statuses, duplicate IDs and moves with unit, Playwright and disk-backed CDP tests.
<!-- AC:END -->
