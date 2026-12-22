---
id: TASK-184.13
title: Ask and answer numbered task questions in the detail panel
status: To Do
assignee: []
created_date: '2026-12-22T14:08:18Z'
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
parent_task_id: TASK-184
priority: medium
type: feature
workflow_history:
  - at: '2026-12-22T14:08:18Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Agents can leave structured questions separate from comments. Users should be able to read, ask and answer them without opening a terminal. Display already-linked project decisions but leave promotion to separate work.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Show questions in order with numbers, authors, dates, answers and decision state. Render multiline content as sanitized Markdown. Show read-only records without edit controls.
- [ ] #2 Ask and answer in a 2.x task using upstream numbering and metadata. Reject empty messages and duplicate answers. Keep 1.x writes free of new sections.
- [ ] #3 Retain typed text on refresh, Escape or failed saves unless explicitly discarded. Detect a concurrently answered or changed question and avoid writing to a different task.
- [ ] #4 Unit, Playwright and CDP tests verify ask, answer, concurrent edit, switch and reload. The 2.0.5 CLI reads the resulting questions.
<!-- AC:END -->
