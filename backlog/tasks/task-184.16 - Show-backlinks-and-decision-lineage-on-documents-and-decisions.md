---
id: TASK-184.16
title: Show backlinks and decision lineage on documents and decisions
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:08:19Z'
updated_date: '2026-12-22T18:35:57Z'
field_updated_at:
  status: '2026-12-22T18:35:57.651Z'
  assignee: '2026-12-22T17:57:33.436Z'
  content: '2026-12-22T18:35:57.651Z'
labels: []
dependencies:
  - TASK-184.15
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-backlinks.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-links.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-lifecycle.ts
modified_files:
  - e2e/content-detail.spec.ts
  - e2e/webview-fixtures/content-detail.html
  - src/core/recordLinks.ts
  - src/extension.ts
  - src/providers/ContentDetailProvider.ts
  - src/providers/TaskDetailProvider.ts
  - src/test/cdp/cross-view.test.ts
  - src/test/unit/webviewMarkdown.test.ts
  - src/webview/components/content-detail/ContentDetail.svelte
  - src/core/recordBacklinks.ts
  - src/test/unit/recordBacklinks.test.ts
  - src/core/RecordDirectoryWatchers.ts
parent_task_id: TASK-184
priority: medium
type: feature
workflow_history:
  - at: '2026-12-22T14:08:19Z'
    status: To Do
  - at: '2026-12-22T17:57:33Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T18:07:32Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
  - at: '2026-12-22T18:19:38Z'
    from: Done
    status: In Progress
  - at: '2026-12-22T18:22:15Z'
    from: In Progress
    status: Done
    checked: {ac: [5]}
  - at: '2026-12-22T18:30:23Z'
    from: Done
    status: In Progress
    unchecked: {ac: [5]}
  - at: '2026-12-22T18:33:34Z'
    from: In Progress
    status: Done
    checked: {ac: [5]}
  - at: '2026-12-22T18:35:12Z'
    from: Done
    status: In Progress
  - at: '2026-12-22T18:35:57Z'
    from: In Progress
    status: Done
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A reader needs to find affected tasks and the decision that replaced an old one. Backlog 2 distinguishes explicit links, promoted Q&A origins and prose mentions. Build on project-aware link resolution.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Show deduplicated referring tasks, documents and decisions with the correct relation. Navigate source questions, predecessors, successors and the current decision safely.
- [x] #2 Match upstream mention rules. Ignore code, existing Markdown links and bare URLs. Respect originating project and revision for scoped links and historic records.
- [x] #3 Cycles, ambiguous IDs and unavailable targets never give a guessed destination or infinite traversal. External edits and project changes refresh the results.
- [x] #4 Unit tests cover indexing and lineage. Playwright and CDP verify navigation and refresh in mixed workspaces.
- [x] #5 Capture a child edit immediately after opening a panel on Linux. Ignore unrelated Markdown and release subscriptions when closed.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Index active tasks and local documents and decisions from verified workspace projects. Match 2.0.5 Markdown mentions, validate source answers and lineage, and resolve each action again before opening it. Refresh active and related project changes without stealing focus. Exercise indexing, UI, scoped links and live refresh in unit, browser and CDP tests. Run CI and independent review.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Addressed review findings on changes during navigation, archived decisions, worktree-specific sources, ambiguous IDs and legacy promotions. Re-review clear. Local CI passed 1568 unit, 330 Playwright, 19 CDP, 4 smoke tests. Doctor, lint, types and local Showboat verified.

GitHub Linux CDP missed the first child task change. Replaced per-directory watcher startup with filtered workspace events, verified scope changes and disposal in a unit test and re-ran the real VS Code test. Independent re-review clear. Local CI passed 1569 unit, 330 Playwright, 19 CDP and 4 smoke tests. Lint, types and doctor passed.

The Linux run also missed later child edits. Add direct directory events for indexed records alongside the workspace watcher and retain the real cross-project regression test.

Supplemented the VS Code event stream with non-recursive Linux record directory watches. Tested immediate edits, file and folder replacement, redirected storage and disposal. Independent review and re-review clear. Local checks passed with 1571 unit tests, 330 Playwright, 19 CDP and 4 smoke tests. Kept the cross-project CDP regression unchanged.

Make the native event test deterministic on macOS where directory starts are asynchronous. Keep the real Linux-only code path under Linux CI and cross-platform coverage for watcher callbacks.

Added deterministic cross-platform change and rename tests, including callbacks from replaced directories. The native event test runs on Linux where the extension subscribes to these events. Re-review clear, 1571 unit tests passed locally, Linux case reserved for CI. Lint, types and doctor passed.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Show deduplicated links from working-copy tasks, documents, and decisions with source answer and successor navigation. Track live edits across configured projects while a record is open.
<!-- SECTION:FINAL_SUMMARY:END -->
