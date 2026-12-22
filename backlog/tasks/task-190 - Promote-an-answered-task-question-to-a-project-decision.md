---
id: TASK-190
title: Promote an answered task question to a project decision
status: To Do
assignee: []
created_date: '2026-12-22T14:10:28Z'
labels: []
dependencies:
  - TASK-184.13
  - TASK-184.15
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-lifecycle.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/web/components/QuestionDecision.tsx
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/decision-source-question.ts
  - TASK-184
priority: low
type: feature
workflow_history:
  - at: '2026-12-22T14:10:28Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Most answers belong on their task. A user can explicitly make a reusable answer a project decision. This is separate from viewing an existing answer or following its decision link.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Offer promotion for eligible answers only. Review the title, project, source and initial decision state before writing. Cancel leaves both records unchanged.
- [ ] #2 Write upstream's paired source_question, answer_promotion and question link. Preserve the answer. Retrying a partial promotion cannot create a second decision or associate a reused ID with the wrong question.
- [ ] #3 Verify round trips, interruption, read-only tasks, missing decisions and both directions of navigation with unit, Playwright and cross-view tests.
<!-- AC:END -->
