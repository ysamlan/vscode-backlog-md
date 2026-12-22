---
id: TASK-187
title: Recommend what to start next with a task Flow view
status: To Do
assignee: []
created_date: '2026-12-22T14:08:58Z'
labels: []
dependencies:
  - TASK-169
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-flow.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/readiness.ts
  - TASK-184
priority: low
type: feature
workflow_history:
  - at: '2026-12-22T14:08:59Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Build on the graph and Ready filter in TASK-169. Flow adds dependency steps and recommends a startable task based on the work it unblocks. Prioritize the current project's tasks before considering workspace aggregation.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Compute step zero, later steps, downstream counts and recommendations as upstream does. Keep already-started tasks distinct from ready ones.
- [ ] #2 Handle cycles, ambiguous and missing IDs and unresolved archived blockers. Keep outside prerequisites visible when narrowing by milestone.
- [ ] #3 Show priority and AC progress on actionable rows and open the selected task. Unit tests compare a fixture to task flow --json. Playwright covers filtering and navigating.
<!-- AC:END -->
