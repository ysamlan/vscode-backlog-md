---
id: TASK-173
title: Warn about duplicate task IDs
status: Done
assignee:
  - '@codex'
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-22T15:26:57Z'
field_updated_at:
  status: '2026-12-22T15:26:57.932Z'
  assignee: '2026-12-22T15:14:44.924Z'
  content: '2026-12-22T15:26:57.932Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.48.0
  - TASK-167.3
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-identity-index.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/readiness.ts
modified_files:
  - e2e/tasks.spec.ts
  - src/core/BacklogParser.ts
  - src/core/GitBranchService.ts
  - src/core/types.ts
  - src/extension.ts
  - src/providers/TasksController.ts
  - src/test/unit/BacklogParser.test.ts
  - src/test/unit/TasksController.test.ts
  - src/test/unit/TasksPanelProvider.test.ts
  - src/test/unit/TasksViewProvider.test.ts
  - src/webview/components/tasks/Tasks.svelte
  - src/webview/lib/types.ts
  - src/core/taskConflicts.ts
  - src/providers/ConflictFileProvider.ts
  - src/test/unit/taskConflicts.test.ts
  - src/webview/components/tasks/TaskConflictWarning.svelte
priority: high
type: feature
workflow_history:
  - at: '2026-12-22T15:14:44Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T15:26:57Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4, 5]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up deferred in TASK-167.3. Upstream v1.48 (82938ac1) detects task IDs claimed by more than one file (for example after a merge) and shows a warning in the web UI, with a doctor command to help resolve them. The extension silently picks one record (board records win over archived ones in dependency lookup).

Research upstream first (AGENTS.md behavior alignment policy): at the `v1.57.4` tag, `src/utils/duplicate-detection.ts`, `src/web/components/DuplicateIdWarning.tsx` and the doctor command in `src/cli.ts` for which folders count, how IDs are compared (canonical, zero padding), and what the warning offers. The extension can point users to upstream's doctor command rather than reimplementing fixes.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Task IDs claimed by more than one file across the folders upstream checks are detected, comparing IDs as upstream does
- [x] #2 The Tasks view shows a warning listing each duplicate ID and its files, which can be opened
- [x] #3 The warning points to upstream's doctor command for resolving duplicates
- [x] #4 Unit tests cover detection; a Playwright test covers the warning; bun run test, lint, typecheck and test:playwright pass
- [x] #5 For 2.x retain identity conflicts before BacklogParser deduplicates. Block ambiguous mutations, link navigation and Ready results. Test active versus historical claims, aliases, independent worktree additions and legitimate repeated IDs across projects.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Check the tagged duplicate detection and worktree identity rules. Collect local and independent worktree claims before deduplication. Test padded IDs, active and historical files, other projects and related copies. Guard ambiguous 2.x lookups, mutation and readiness, and offer a warning with validated links to the actual files. Explore the webview, test the flow in Playwright, capture proof, review and run CI.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Review identified stale in-flight lookups, branch-only creations, related worktrees, mixed prefixes and project-scoped preview URIs. Addressed these and added a squash-merge regression after testing on this checkout. Re-review cleared. Full local CI, separate checks and doctor passed. Verified the warning and real file navigation in VS Code with Showboat and checked both records remained unchanged. Active branch evidence uses available local Git refs without a network fetch on read.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Warn about duplicate task IDs before deduplication with direct links and backlog doctor guidance. Exclude ambiguous 2.x IDs from edits, links and readiness, including independent branch or worktree additions. Preserve normal 1.x task selection.
<!-- SECTION:FINAL_SUMMARY:END -->
