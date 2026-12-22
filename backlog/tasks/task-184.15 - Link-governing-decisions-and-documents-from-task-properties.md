---
id: TASK-184.15
title: Link governing decisions and documents from task properties
status: To Do
assignee: []
created_date: '2026-12-22T14:08:18Z'
labels: []
dependencies:
  - TASK-184.3
  - TASK-184.7
  - TASK-184.8
  - TASK-184.11
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-links.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-references.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/record-reference.ts
parent_task_id: TASK-184
priority: medium
type: feature
workflow_history:
  - at: '2026-12-22T14:08:19Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The extension treats many references as file paths or URLs. Upstream now has decisions as a dedicated field and distinguishes project records, paths, unknown names and optional Groma references. Reuse TASK-167.11 for inline task mentions.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Open unambiguous document and decision IDs, scoped references and exact paths in the owning project. Keep fragments, safe external links and existing file navigation working.
- [ ] #2 Allow adding and removing 2.x governing decisions without rewriting unrelated references. Surface missing, rejected, archived and superseded decisions and link the active successor where known.
- [ ] #3 Keep unresolved names and Groma references readable and intact. Never launch a map, infer a file from arbitrary text or guess among duplicate IDs.
- [ ] #4 Test same IDs across projects, padded IDs, missing targets, invalid paths, read-only records and saved links with unit and Playwright tests.
<!-- AC:END -->
