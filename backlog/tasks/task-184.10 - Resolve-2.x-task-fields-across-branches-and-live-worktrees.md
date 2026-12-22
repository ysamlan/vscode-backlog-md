---
id: TASK-184.10
title: Resolve 2.x task fields across branches and live worktrees
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:22Z'
updated_date: '2026-12-22T15:54:13Z'
field_updated_at:
  status: '2026-12-22T15:54:13.209Z'
  assignee: '2026-12-22T15:41:19.595Z'
  content: '2026-12-22T15:54:13.209Z'
labels: []
dependencies:
  - TASK-184.3
  - TASK-184.9
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-fields.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-identity-index.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/git/record-reader.ts
modified_files:
  - e2e/task-detail.spec.ts
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/FileWatcher.ts
  - src/core/GitBranchService.ts
  - src/core/dependencyReadiness.ts
  - src/core/taskAllocation.ts
  - src/core/taskConflicts.ts
  - src/core/types.ts
  - src/extension.ts
  - src/providers/ConflictFileProvider.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TaskPreviewViewProvider.ts
  - src/providers/TasksController.ts
  - src/test/unit/taskHistory.test.ts
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/components/tasks/CompactTaskDetails.svelte
  - src/core/taskGraph.ts
  - src/core/taskVersions.ts
  - src/test/unit/taskVersions.test.ts
  - src/webview/components/shared/FieldSources.svelte
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:22Z'
    status: To Do
  - at: '2026-12-22T15:41:19Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T15:54:13Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
CrossBranchTaskLoader currently chooses an entire task via task_resolution_strategy. A 2.x task can have a newer status in one source and newer content in another. The source also affects which dependencies are satisfied.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Resolve status, assignee, labels and content independently using upstream evidence and tie breaks. Separate conflicting identities from genuine copies and renames. Expose provenance and avoid copying remote content into a local edit.
- [x] #2 Read linked worktrees and respect filesystem_only, check_active_branches, remote_operations and active_branch_days. Test zero as all branches, explicit limits and 1.x resolution strategies.
- [x] #3 Resolve dependency facts from the correct source, merge history for display only and keep foreign records read-only. Refresh on checkout changes without polling loops.
- [x] #4 Test divergence, dirty linked worktrees, conflicts, deleted files, stale writes and branch switches in temporary Git repositories. Benchmark large branch sets.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Test divergent Git histories, dirty worktrees, deletions, filters, and write safety in disposable repositories. Resolve fields from per-edit evidence, attribute the winning values, and compute dependency status in the checkout supplying content. Keep merged history display-only and revalidate visible updates under lock. Watch for checkout changes, benchmark many branches, and verify the UI, review findings and full CI.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Independent review cleared fixes for duplicate claims, UTC cutoffs, mixed branch histories, stale local and foreign edits, assignment refresh, checkout switches and drop handling. A disposable VS Code checkout switch and CLI comparison confirmed field sources without file changes. A synthetic benchmark resolved 250 tasks across 250 divergent branches in 122–168 ms over three runs on this Mac. Local CI passed, with 1,426 unit tests in the final rerun. 1.x still uses the existing strategy loader.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Resolve task content, status, labels and assignee from Git and disk evidence, retain checkout-specific dependency facts, and merge history for display. Attribute foreign fields in the preview and detail views, including read-only source snapshots. Recheck edits, assignments and mixed-board drops before writing.
<!-- SECTION:FINAL_SUMMARY:END -->
