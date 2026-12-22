---
id: TASK-184.6
title: Confirm unfinished acceptance criteria and assignment takeovers in 2.x
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:20Z'
updated_date: '2026-12-22T16:35:01Z'
field_updated_at:
  status: '2026-12-22T16:35:01.820Z'
  assignee: '2026-12-22T16:19:02.729Z'
  content: '2026-12-22T16:35:01.821Z'
labels: []
dependencies:
  - TASK-184.3
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-completion.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-fields.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/backlog.ts
modified_files:
  - e2e/task-detail.spec.ts
  - e2e/tasks.spec.ts
  - src/core/BacklogWriter.ts
  - src/core/taskHistory.ts
  - src/core/taskMoves.ts
  - src/extension.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TaskPreviewViewProvider.ts
  - src/providers/TasksController.ts
  - src/test/cdp/cross-view.test.ts
  - src/test/unit/TaskDetailProvider.test.ts
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/components/task-detail/TaskHeader.svelte
  - src/webview/components/tasks/CompactTaskDetails.svelte
  - src/webview/components/tasks/Tasks.svelte
  - src/core/taskConfirmation.ts
  - src/providers/confirmTaskChange.ts
  - src/test/unit/taskConfirmation.test.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:21Z'
    status: To Do
  - at: '2026-12-22T16:19:02Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T16:35:01Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The 2.0.5 completion guard checks acceptance criteria when entering the final status. A DoD-only open item succeeded in a CLI probe despite broader migration-guide wording. Replacing or clearing a holder requires confirming the current assignment.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Use the resulting checklist on creation, promotion, status menus and board moves. Show open AC numbers before overriding. Leave boxes open after confirmation. DoD alone and edits already in the final status do not trigger this prompt.
- [x] #2 Replacing or clearing a populated assignment shows the holder and confirms against the reviewed revision, including repeat claims under the same name. Unrelated saves never submit a takeover.
- [x] #3 Cancellation or a concurrent change causes no write or callback and reverts optimistic UI. A confirmed move produces one history entry and callback.
- [x] #4 Cover 1.x, custom status ordering, combined edits and two writers in unit tests, with Playwright and CDP for drag, reassignment, cancellation and disk state.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Check the resulting AC list and visible assignee under lock. Release locks while the user reviews the exact change, then recheck revision, project, status and field evidence before publishing. Route all task editing surfaces through confirmation and roll back rejected moves. Verify combined edits, custom final status, CLI behavior and concurrent changes with unit, browser and VS Code coverage. Run independent review and CI before opening the PR.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Independent review and re-review resolved assignment, stale selection, card ordering and neighbor validation findings. Local CI passed with 1469 unit, 318 Playwright, 15 CDP and 4 extension smoke tests. CLI readback and screenshots in tmp/proof-184.6/demo.md. Files are replaced individually, so an I/O failure can still interrupt a multi-file drop.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added 2.x review of open acceptance criteria and populated assignment changes, with revision checks after the prompt and a new clock for repeat claims. Protect selection, neighboring cards and rollback, while leaving 1.x unchanged.
<!-- SECTION:FINAL_SUMMARY:END -->
