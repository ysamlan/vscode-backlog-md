---
id: TASK-184.11
title: Switch between a 2.x workspace root and its child projects
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:22Z'
updated_date: '2026-12-22T17:18:20Z'
field_updated_at:
  status: '2026-12-22T17:18:20.172Z'
  assignee: '2026-12-22T16:59:35.050Z'
  content: '2026-12-22T17:18:20.172Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/file-system/workspace.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/workspace.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/workspace-watch.ts
modified_files:
  - e2e/task-detail.spec.ts
  - src/core/BacklogParser.ts
  - src/core/BacklogWorkspaceManager.ts
  - src/core/BacklogWriter.ts
  - src/core/StatusCallbackRunner.ts
  - src/core/projectFormat.ts
  - src/core/taskAllocation.ts
  - src/core/taskConflicts.ts
  - src/extension.ts
  - src/language/documentSelector.ts
  - src/providers/BaseViewProvider.ts
  - src/providers/ContentDetailProvider.ts
  - src/providers/TaskCreatePanel.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TaskPreviewViewProvider.ts
  - src/providers/TasksController.ts
  - src/providers/TasksPanelProvider.ts
  - src/providers/TasksViewProvider.ts
  - src/providers/confirmTaskChange.ts
  - src/providers/tasksWebviewHtml.ts
  - src/test/cdp/cross-view.test.ts
  - src/test/cdp/lib/cdp-helpers.ts
  - src/test/unit/TaskCreatePanel.test.ts
  - src/test/unit/TaskDetailProvider.test.ts
  - src/webview/components/shared/MarkdownEditor.svelte
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/stores/vscode.svelte.ts
  - src/core/storagePaths.ts
  - src/core/workspaceProjects.ts
  - src/test/unit/workspaceProjects.test.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:22Z'
    status: To Do
  - at: '2026-12-22T16:59:35Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T17:18:20Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogWorkspaceManager already switches VS Code workspace folders. A Backlog 2 workspace can contain its own records plus recursively configured projects under a single VS Code folder. Start with one active project at a time.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Discover the root and nested configured projects with upstream selectors. Preserve root records, hidden and custom directories, and VS Code multi-root behavior. Never treat 1.x categories as paths.
- [x] #2 Scope IDs, callbacks, configuration, file watchers, editor providers, cached selections and writes by owning project. Identical IDs in sibling projects never collide. Dependencies stay project-local.
- [x] #3 Handle unavailable directories, cycles, aliases and duplicate selectors without hanging or silently selecting another project. Respect workspace trust and avoid unintended access outside the chosen roots.
- [x] #4 Verify persistence, switching, stale panels, pending saves and config reload in mixed-version fixtures with unit and cross-view tests. Combined lists and search are deferred.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Discover trusted workspace members through 2.x configuration, constrain paths to each opened workspace, and retain the root plus VS Code multi-root selection. Reconcile configuration changes, prevent stale view events or pending edits crossing projects, bind editor providers to the active data directory and test overlapping task IDs. Use scoped unit and CDP tests, visual proof, independent review and full CI.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Added tests for mixed configurations, selector and path collisions, stale webviews, pending writes and config reloads. Fixed independent review findings and verified the final picker in VS Code. All 1513 units passed, along with lint, types, doctor, local CI (322 Playwright, 17 CDP, 4 extension tests) and Showboat. Combined views remain in TASK-185.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Extend Select Active Backlog to trusted 2.x child projects, keeping root records, multi-root workspaces and 1.x categories. Bind panels, pending saves, selectors, watchers and callbacks to the owning project. Reject ambiguous or redirected storage and recover rejected edits in an untitled editor.
<!-- SECTION:FINAL_SUMMARY:END -->
