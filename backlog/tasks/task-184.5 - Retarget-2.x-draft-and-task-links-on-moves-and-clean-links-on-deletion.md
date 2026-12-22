---
id: TASK-184.5
title: Retarget 2.x draft and task links on moves and clean links on deletion
status: To Do
assignee: []
created_date: '2026-12-22T14:07:20Z'
labels: []
dependencies:
  - TASK-184.3
  - TASK-184.4
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-links.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/backlog.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:20Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The 1.x writer removes links on demotion. Upstream BACK-1059, BACK-1061 and BACK-1063 retarget references and dependencies when an ID changes. A direct demotion may retain its status for later promotion, unlike a status edit to Draft.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Test both direct moves and status edits. Match 2.x status retention, fresh IDs, parent/subtask rules, workflow events and self-link removal. Keep 1.x behavior.
- [ ] #2 Retarget matching dependencies and references to the new ID once across board, completed, archived and draft files. Deletion removes vacated links. Preserve unrelated prose, filenames, URLs and qualified references.
- [ ] #3 Revalidate affected files before writes. Never guess between claimants. A failed operation reports records already changed and those skipped, leaving recoverable data.
- [ ] #4 Use temporary-project tests for padded IDs, drafts sharing task numbers, archived drafts, duplicate claims, refusal with children and interrupted writes. Verify through both CLI and extension.
<!-- AC:END -->
