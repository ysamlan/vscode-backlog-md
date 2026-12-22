---
id: TASK-184.11
title: Switch between a 2.x workspace root and its child projects
status: To Do
assignee: []
created_date: '2026-12-22T14:07:22Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/file-system/workspace.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/workspace.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/workspace-watch.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:22Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogWorkspaceManager already switches VS Code workspace folders. A Backlog 2 workspace can contain its own records plus recursively configured projects under a single VS Code folder. Start with one active project at a time.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Discover the root and nested configured projects with upstream selectors. Preserve root records, hidden and custom directories, and VS Code multi-root behavior. Never treat 1.x categories as paths.
- [ ] #2 Scope IDs, callbacks, configuration, file watchers, editor providers, cached selections and writes by owning project. Identical IDs in sibling projects never collide. Dependencies stay project-local.
- [ ] #3 Handle unavailable directories, cycles, aliases and duplicate selectors without hanging or silently selecting another project. Respect workspace trust and avoid unintended access outside the chosen roots.
- [ ] #4 Verify persistence, switching, stale panels, pending saves and config reload in mixed-version fixtures with unit and cross-view tests. Combined lists and search are deferred.
<!-- AC:END -->
