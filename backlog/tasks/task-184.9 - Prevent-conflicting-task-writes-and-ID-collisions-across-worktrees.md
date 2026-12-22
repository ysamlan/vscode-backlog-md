---
id: TASK-184.9
title: Prevent conflicting task writes and ID collisions across worktrees
status: To Do
assignee: []
created_date: '2026-12-22T14:07:21Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/test/worktree-task-id-allocation.test.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/file-system/replace-record.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-identity-index.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:22Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogWriter allocates from local directories and writes files directly. A CLI or another checkout can create or edit the same record during an extension operation. Upstream coordinates writes and checks identity across live worktrees.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Match upstream project-scoped ID reservation for creation, subtask creation and promotion. Include live checkout records and historical IDs without conflating unrelated workspace projects.
- [ ] #2 Coordinate writes with the 2.x CLI or fail safely on contention. Recheck identity and source before replacement. Preserve edits from another client and report an actionable conflict.
- [ ] #3 Cover simultaneous allocation, renamed files, duplicate IDs, stale autosaves, lock cleanup and failure to access another worktree with temporary Git repositories. Preserve filesystem-only operation.
- [ ] #4 Run an interop test with the pinned CLI against throwaway copies. Never run the CLI against the checked-in 1.x fixtures.
<!-- AC:END -->
