---
id: TASK-171
title: Rename and remove milestones
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-22T14:09:57Z'
field_updated_at:
  content: '2026-12-22T14:09:57.592Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.45.0
  - TASK-167.3
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/milestone-lifecycle.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/backlog.ts
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up deferred in TASK-167.3. Upstream v1.45 (3901c4b4) added milestone editing in the web UI, and upstream's CLI/MCP can rename, remove and archive milestones (the Backlog MCP exposes `milestone_rename`, `milestone_remove`, `milestone_archive`). The extension can create milestones but not rename or remove them.

Research upstream first (AGENTS.md behavior alignment policy): at the `v1.57.4` tag, `src/core/milestones.ts`, the milestone operations in `src/core/backlog.ts` and the web milestones page, to match what a rename does to tasks that reference the milestone (by ID or title), what remove does to those tasks, and how archived milestones (`archive/milestones/`) behave.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Users can rename a milestone; tasks that reference it are updated exactly as upstream updates them
- [ ] #2 Users can remove (or archive, matching upstream's options) a milestone; referencing tasks are handled as upstream handles them, after a confirmation
- [ ] #3 Milestone files keep upstream's format (id, title, optional due_date)
- [ ] #4 Unit tests on a temporary backlog cover rename and remove side effects; Playwright tests cover the UI; bun run test, lint, typecheck and test:playwright pass
- [ ] #5 For 2.x distinguish removal, archive and deletion. Verify BACK-1060 cleanup of milestone links across active and historical tasks and drafts on deletion. Name changed and skipped files if interrupted.
<!-- AC:END -->
