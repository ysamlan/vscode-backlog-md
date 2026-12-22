---
id: TASK-185
title: Combine project task lists and search across a Backlog workspace
status: To Do
assignee: []
created_date: '2026-12-22T14:08:58Z'
labels: []
dependencies:
  - TASK-184.11
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/superproject-queries.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/project-list-queries.ts
  - TASK-184
priority: low
type: feature
workflow_history:
  - at: '2026-12-22T14:08:58Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Deferred until switching between projects is reliable. Upstream lets people search across the workspace root, intermediate projects and leaves. In a combined view, an ID or status alone cannot identify the owner.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Include each project once, including the root. Display project identity on results and route selection, edits and creation explicitly to the owner.
- [ ] #2 Run filters and readiness within each project's configuration. Disambiguate repeated task, doc and decision IDs. Handle an inaccessible project without hiding the rest.
- [ ] #3 Test mixed statuses, prefixes, same IDs, nested folders, combined search and switching back to a single project. Verify ownership on disk with CDP.
<!-- AC:END -->
