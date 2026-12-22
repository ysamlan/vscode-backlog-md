---
id: TASK-186
title: Show the recorded workflow history in task detail
status: To Do
assignee: []
created_date: '2026-12-22T14:08:58Z'
labels: []
dependencies:
  - TASK-184.3
  - TASK-184.10
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/workflow-history.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/parser.ts
  - TASK-184
priority: low
type: feature
workflow_history:
  - at: '2026-12-22T14:08:58Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Recording correct events is compatibility work. This later view exposes transitions and checklist changes to readers. TASK-36 covers recently modified tasks on the dashboard, a different source and scope.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Render board entry, status changes and AC or DoD checks and unchecks chronologically with local times and UTC details. Avoid inferring authors or today's text for historical item numbers.
- [ ] #2 Respect merged display history without persisting it. Missing events, legacy tasks and malformed entries never fabricate transitions.
- [ ] #3 Unit and Playwright tests cover renumbered lists, same-second edits, repeated events across sources, read-only records and live refresh.
<!-- AC:END -->
