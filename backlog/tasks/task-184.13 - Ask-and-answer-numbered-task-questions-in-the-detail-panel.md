---
id: TASK-184.13
title: Ask and answer numbered task questions in the detail panel
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:08:18Z'
updated_date: '2026-12-22T17:38:10Z'
field_updated_at:
  status: '2026-12-22T17:38:10.360Z'
  assignee: '2026-12-22T17:26:50.785Z'
  content: '2026-12-22T17:38:10.360Z'
labels: []
dependencies:
  - TASK-184.2
  - TASK-184.3
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/web/components/TaskQuestions.tsx
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-lifecycle.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/task-questions.ts
modified_files:
  - e2e/task-detail.spec.ts
  - e2e/webview-fixtures/task-detail.html
  - src/core/BacklogWriter.ts
  - src/core/modernDecisions.ts
  - src/core/taskQuestions.ts
  - src/core/types.ts
  - src/providers/TaskDetailProvider.ts
  - src/test/cdp/cross-view.test.ts
  - src/test/unit/TaskDetailProvider.test.ts
  - src/test/unit/taskQuestions.test.ts
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/lib/types.ts
  - src/webview/components/task-detail/TaskQuestions.svelte
  - src/webview/lib/questionMarkdown.ts
  - package.json
  - bun.lock
parent_task_id: TASK-184
priority: medium
type: feature
workflow_history:
  - at: '2026-12-22T14:08:18Z'
    status: To Do
  - at: '2026-12-22T17:26:50Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T17:38:10Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Agents can leave structured questions separate from comments. Users should be able to read, ask and answer them without opening a terminal. Display already-linked project decisions but leave promotion to separate work.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Show questions in order with numbers, authors, dates, answers and decision state. Render multiline content as sanitized Markdown. Show read-only records without edit controls.
- [x] #2 Ask and answer in a 2.x task using upstream numbering and metadata. Reject empty messages and duplicate answers. Keep 1.x writes free of new sections.
- [x] #3 Retain typed text on refresh, Escape or failed saves unless explicitly discarded. Detect a concurrently answered or changed question and avoid writing to a different task.
- [x] #4 Unit, Playwright and CDP tests verify ask, answer, concurrent edit, switch and reload. The 2.0.5 CLI reads the resulting questions.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Add a dedicated ask or answer command under the existing 2.x task lock, validating the original question and round-tripping the updated Markdown. Render sanitized questions in task detail, keep unfinished text scoped to the originating task and show verified decision state. Cover CLI interoperability, stale saves, switching and read-only behavior with unit, browser and VS Code tests. Verify visual proof and review independently before opening the PR.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Addressed independent review findings on replacement task identity, failed task switches, unsaved messages and decision provenance. Verified CLI round-trips, concurrent changes, browser tests and a VS Code Showboat walkthrough. Local CI passed with 1545 units, 327 Playwright, 18 CDP and 4 VS Code tests. Final style verification included all 109 detail browser tests, unit tests, lint, typecheck and doctor.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Ask and answer task questions with 2.0.5 numbering, locking and metadata. Display sanitized Markdown, timestamps, attribution and decision state. Keep unsent messages attached to the original record through refreshes, errors, Escape and task changes. Show read-only questions without mutation controls.
<!-- SECTION:FINAL_SUMMARY:END -->
