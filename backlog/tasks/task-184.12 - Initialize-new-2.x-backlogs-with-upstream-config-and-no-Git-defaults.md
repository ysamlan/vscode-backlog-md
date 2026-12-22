---
id: TASK-184.12
title: Initialize new 2.x backlogs with upstream config and no-Git defaults
status: To Do
assignee: []
created_date: '2026-12-22T14:08:17Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/init.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/config-schema.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/prefix-config.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/constants/index.ts
parent_task_id: TASK-184
priority: medium
type: task
workflow_history:
  - at: '2026-12-22T14:08:18Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The extension creates its own config in initBacklog.ts. The existing wizard assumes 1.x fields, a 30-day branch window and a letters-only prefix. Upstream added data versioning, reserved prefixes and support for running without Git.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Offer a deliberate 2.x initialization path with the upstream data marker, selected directory, project name, statuses and prefix. Reject reserved prefixes. Keep the 1.x option.
- [ ] #2 Use the tagged 2.x defaults, including a zero branch-age window for new projects. In filesystem-only mode disable Git-dependent settings and operations.
- [ ] #3 An existing project is never silently upgraded or restamped. Do not install agent instructions without permission. Coordinate setup with TASK-167.15.
- [ ] #4 Compare generated config with disposable CLI-initialized repos. Test custom roots, no Git, invalid settings, cancellation and 1.x behavior.
<!-- AC:END -->
