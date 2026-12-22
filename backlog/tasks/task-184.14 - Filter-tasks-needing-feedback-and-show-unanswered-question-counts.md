---
id: TASK-184.14
title: Filter tasks needing feedback and show unanswered question counts
status: To Do
assignee: []
created_date: '2026-12-22T14:08:18Z'
updated_date: '2026-12-22T14:25:47Z'
field_updated_at:
  content: '2026-12-22T14:25:47.642Z'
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
parent_task_id: TASK-184
priority: medium
type: feature
workflow_history:
  - at: '2026-12-22T14:08:18Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
An unanswered question can be actionable even when a task has no blockers. Users need a short route from a list or card to the question. Share the existing Tasks filters and keep this independent of comments and dependency readiness.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Match upstream needsFeedback and openQuestionCount for empty, unanswered, answered and promoted Q&A. Count tasks separately from questions.
- [ ] #2 Board and list show an accessible count and a Needs feedback filter that composes with current filters. An action opens the correct task and question.
- [ ] #3 Answering the last open question or receiving a file change updates counts and filter results across views. Keep unrelated 1.x layouts unchanged.
- [ ] #4 Unit and Playwright tests cover combinations, narrow sidebars, clearing filters and switching projects. Verify cross-view refresh with CDP.
<!-- AC:END -->
