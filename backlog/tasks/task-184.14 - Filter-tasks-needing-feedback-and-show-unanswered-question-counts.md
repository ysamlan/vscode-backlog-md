---
id: TASK-184.14
title: Filter tasks needing feedback and show unanswered question counts
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:08:18Z'
updated_date: '2026-12-22T17:47:46Z'
field_updated_at:
  status: '2026-12-22T17:47:46.954Z'
  assignee: '2026-12-22T17:38:42.895Z'
  content: '2026-12-22T17:47:46.954Z'
labels: []
dependencies:
  - TASK-184.2
  - TASK-184.13
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-questions.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/web/components/OpenQuestionsMark.tsx
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/web/components/TasksPage.tsx
modified_files:
  - e2e/tasks.spec.ts
  - src/core/types.ts
  - src/extension.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TasksController.ts
  - src/test/cdp/cross-view.test.ts
  - src/test/unit/TaskDetailProvider.test.ts
  - src/webview/components/kanban/KanbanBoard.svelte
  - src/webview/components/list/ListView.svelte
  - src/webview/components/shared/TaskCard.svelte
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/components/task-detail/TaskQuestions.svelte
  - src/webview/components/tasks/Tasks.svelte
  - src/webview/lib/types.ts
  - src/webview/styles.css
  - src/core/feedback.ts
  - src/test/unit/feedback.test.ts
  - src/webview/components/shared/FeedbackMark.svelte
parent_task_id: TASK-184
priority: medium
type: feature
workflow_history:
  - at: '2026-12-22T14:08:18Z'
    status: To Do
  - at: '2026-12-22T17:38:42Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T17:47:46Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
An unanswered question can be actionable even when a task has no blockers. Users need a short route from a list or card to the question. Share the existing Tasks filters and keep this independent of comments and dependency readiness.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Match upstream needsFeedback and openQuestionCount for empty, unanswered, answered and promoted Q&A. Count tasks separately from questions.
- [x] #2 Board and list show an accessible count and a Needs feedback filter that composes with current filters. An action opens the correct task and question.
- [x] #3 Answering the last open question or receiving a file change updates counts and filter results across views. Keep unrelated 1.x layouts unchanged.
- [x] #4 Unit and Playwright tests cover combinations, narrow sidebars, clearing filters and switching projects. Verify cross-view refresh with CDP.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Use the upstream unanswered-question count and newest open question. Add a shared Needs feedback toggle for the active board and list, preserve other filters and ordinal context, and open the matching question from its count. Verify reloads, project changes and final-answer refresh with unit, Playwright, CDP and visual proof. Review independently and run local CI.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Fixed review findings for nested controls and mounting a detail panel during navigation. Re-review clear. Ran 1548 unit, 328 Playwright, 18 CDP, 4 extension tests, full local CI, lint, types and doctor. Verified local Showboat proof with a filtered board and focus on Q2.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added the Needs feedback toggle for the active board and list with separate task and open-question counts, filter composition, and a jump to the newest unanswered question. Clearing or answering the last question updates both views.
<!-- SECTION:FINAL_SUMMARY:END -->
