---
id: TASK-188
title: Show time-windowed delivery and blocker statistics
status: To Do
assignee: []
created_date: '2026-12-22T14:08:59Z'
labels: []
dependencies:
  - TASK-184.3
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/statistics.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/statistics-time.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/statistics-tasks.ts
  - TASK-184
priority: low
type: feature
workflow_history:
  - at: '2026-12-22T14:08:59Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-35 tracks overall completion and milestone progress. Upstream Statistics also separates current actionable work from period metrics. Start with one project and a few measures that users can verify against the underlying tasks.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Separate live counts for blocked, waiting and overdue work from completions and lead time in a selected period. Document how incomplete legacy history affects each measure.
- [ ] #2 Honor configured statuses, reopened tasks, drafts, history folders and window boundaries. Do not infer exact transitions from file modification time.
- [ ] #3 Compare deterministic fixtures with upstream statistics and cover empty data and drill-down to task results with Playwright.
<!-- AC:END -->
