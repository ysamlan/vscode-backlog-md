---
id: TASK-184.5
title: Retarget 2.x draft and task links on moves and clean links on deletion
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:20Z'
updated_date: '2026-12-22T16:18:26Z'
field_updated_at:
  status: '2026-12-22T16:18:26.520Z'
  assignee: '2026-12-22T16:04:39.810Z'
  content: '2026-12-22T16:18:26.520Z'
labels: []
dependencies:
  - TASK-184.3
  - TASK-184.4
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-links.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/backlog.ts
modified_files:
  - src/core/BacklogWriter.ts
  - src/core/taskLifecycle.ts
  - src/providers/TaskCreatePanel.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TaskPreviewViewProvider.ts
  - src/providers/TasksController.ts
  - src/test/unit/TaskCreatePanel.test.ts
  - src/test/unit/completedHistory.test.ts
  - src/test/unit/projectFormat.test.ts
  - src/test/unit/taskHistory.test.ts
  - src/core/taskMoves.ts
  - src/test/unit/taskMoves.test.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:20Z'
    status: To Do
  - at: '2026-12-22T16:04:39Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T16:18:26Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The 1.x writer removes links on demotion. Upstream BACK-1059, BACK-1061 and BACK-1063 retarget references and dependencies when an ID changes. A direct demotion may retain its status for later promotion, unlike a status edit to Draft.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Test both direct moves and status edits. Match 2.x status retention, fresh IDs, parent/subtask rules, workflow events and self-link removal. Keep 1.x behavior.
- [x] #2 Retarget matching dependencies and references to the new ID once across board, completed, archived and draft files. Deletion removes vacated links. Preserve unrelated prose, filenames, URLs and qualified references.
- [x] #3 Revalidate affected files before writes. Never guess between claimants. A failed operation reports records already changed and those skipped, leaving recoverable data.
- [x] #4 Use temporary-project tests for padded IDs, drafts sharing task numbers, archived drafts, duplicate claims, refusal with children and interrupted writes. Verify through both CLI and extension.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Verify promotion, demotion, status edits and delete using the CLI and native writer in disposable records. Test self-links, duplicates, hierarchy, partial failures and 1.x compatibility. Reuse project locks, ID reservation and revision checks across the source and linked records. Keep unrelated bytes intact and report partial results. Review and verify all changes before opening a PR.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Independent review found panel ownership, stale-field, lock, legacy parent and filename edge cases. Fixed and re-reviewed. Verified a CLI demotion followed by VS Code promotion and CLI readback in tmp/proof-184.5/demo.md. Local CI passed with 1456 unit, 316 Playwright, 14 CDP, and 4 extension smoke tests. Unit, lint, typecheck and doctor passed after the final parent fix.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Promote and demote 2.x records using fresh IDs, preserving direct-move status, recording workflow transitions, and updating exact links across all five folders. Deletion clears vacated links. Protect draft autosaves, discarded records and partial moves with allocation locks, identity checks and revision checks. Keep legacy behavior.
<!-- SECTION:FINAL_SUMMARY:END -->
