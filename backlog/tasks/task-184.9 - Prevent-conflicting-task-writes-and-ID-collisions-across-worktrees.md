---
id: TASK-184.9
title: Prevent conflicting task writes and ID collisions across worktrees
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:21Z'
updated_date: '2026-12-22T15:40:50Z'
field_updated_at:
  status: '2026-12-22T15:40:50.365Z'
  assignee: '2026-12-22T15:27:19.808Z'
  content: '2026-12-22T15:40:50.365Z'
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
modified_files:
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/GitBranchService.ts
  - src/core/projectFormat.ts
  - src/extension.ts
  - src/test/unit/projectFormat.test.ts
  - src/core/taskAllocation.ts
  - src/core/taskLocks.ts
  - src/test/unit/taskLocks.test.ts
  - ThirdPartyNotices.txt
  - package.json
  - bun.lock
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:22Z'
    status: To Do
  - at: '2026-12-22T15:27:19Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T15:40:50Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogWriter allocates from local directories and writes files directly. A CLI or another checkout can create or edit the same record during an extension operation. Upstream coordinates writes and checks identity across live worktrees.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Match upstream project-scoped ID reservation for creation, subtask creation and promotion. Include live checkout records and historical IDs without conflating unrelated workspace projects.
- [x] #2 Coordinate writes with the 2.x CLI or fail safely on contention. Recheck identity and source before replacement. Preserve edits from another client and report an actionable conflict.
- [x] #3 Cover simultaneous allocation, renamed files, duplicate IDs, stale autosaves, lock cleanup and failure to access another worktree with temporary Git repositories. Preserve filesystem-only operation.
- [x] #4 Run an interop test with the pinned CLI against throwaway copies. Never run the CLI against the checked-in 1.x fixtures.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Test conflicting autosaves, CLI lock paths, checkout switches and simultaneous allocations on temporary projects. Recheck local identities and input revisions under the matching locks. Reserve active and historical IDs across local and linked checkouts, including Git tips, while isolating unrelated projects and filesystem-only work. Expose safe 2.x creation and share allocation with the upcoming promotion workflow. Verify CLI interoperability, review and run CI.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Independent review cleared fixes for padded draft locks, redirects, root-only configuration, parent IDs, remote scope, filename claims and atomic writes. All local checks passed on rerun after one CDP input timeout. A live CLI proof verified both contention directions and recovery. TASK-184.5 will use the shared allocator to enable draft promotion and retarget links.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Protect 2.x edits and checklist toggles with CLI-compatible locks and atomic publication. Reserve task IDs across local, historical and linked records. Guard checkout switches and stale sources.
<!-- SECTION:FINAL_SUMMARY:END -->
