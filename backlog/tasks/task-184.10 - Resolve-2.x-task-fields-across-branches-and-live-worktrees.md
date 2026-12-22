---
id: TASK-184.10
title: Resolve 2.x task fields across branches and live worktrees
status: To Do
assignee: []
created_date: '2026-12-22T14:07:22Z'
labels: []
dependencies:
  - TASK-184.3
  - TASK-184.9
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-fields.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-identity-index.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/git/record-reader.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:22Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
CrossBranchTaskLoader currently chooses an entire task via task_resolution_strategy. A 2.x task can have a newer status in one source and newer content in another. The source also affects which dependencies are satisfied.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Resolve status, assignee, labels and content independently using upstream evidence and tie breaks. Separate conflicting identities from genuine copies and renames. Expose provenance and avoid copying remote content into a local edit.
- [ ] #2 Read linked worktrees and respect filesystem_only, check_active_branches, remote_operations and active_branch_days. Test zero as all branches, explicit limits and 1.x resolution strategies.
- [ ] #3 Resolve dependency facts from the correct source, merge history for display only and keep foreign records read-only. Refresh on checkout changes without polling loops.
- [ ] #4 Test divergence, dirty linked worktrees, conflicts, deleted files, stale writes and branch switches in temporary Git repositories. Benchmark large branch sets.
<!-- AC:END -->
