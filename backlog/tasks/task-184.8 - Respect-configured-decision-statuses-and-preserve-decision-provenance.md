---
id: TASK-184.8
title: Respect configured decision statuses and preserve decision provenance
status: To Do
assignee: []
created_date: '2026-12-22T14:07:21Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-lifecycle.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/decision-status.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/decision-source-question.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:21Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogParser lowercases decision status into a fixed set. Backlog 2 adds decision_statuses and promotion metadata spanning answers, project decisions and workspace records. Existing decisions can also retain a status that has since been removed.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Read configured spelling and order. Default new decisions to configured proposed or the first entry. Retain unknown stored statuses on unrelated edits and refuse invalid explicit transitions.
- [ ] #2 Preserve source_question, answer_promotion, source_project, source_decision, promotion_pending, superseded_by and unknown YAML. Resolve source and successor links only when unambiguous.
- [ ] #3 Match upstream section and timestamp rules for existing writes. Keep the 1.x writer and status behavior available.
- [ ] #4 Test custom statuses, stale links, pending promotions, marked and unmarked sections and unchanged metadata against both tagged formats.
<!-- AC:END -->
