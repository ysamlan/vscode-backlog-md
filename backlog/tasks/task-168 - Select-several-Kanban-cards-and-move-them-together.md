---
id: TASK-168
title: Select several Kanban cards and move them together
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-13T16:40:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.51.0
  - TASK-167.3
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up deferred in TASK-167.3. Upstream v1.51 (8ad6cc6e) lets users select several cards and move them between statuses in one action, with ordinals assigned for the whole group.

Research upstream first (AGENTS.md behavior alignment policy): at the `v1.57.4` tag, `src/core/reorder.ts`, the multi-task move in `src/core/backlog.ts`, the server endpoint in `src/server/index.ts`, and the web board's selection handling, to match selection gestures, ordinal assignment, status callbacks per task, and how read-only tasks in a selection are treated.

Deferred because it complicates the extension's drag-and-drop code and its Playwright and CDP tests; plan the selection model and test approach before building.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Users can select several cards (gestures matching upstream where they make sense in a webview, plus keyboard) and see the selection clearly
- [ ] #2 Dragging or moving a selection changes every selected task's status and assigns ordinals as upstream does, in one write per task
- [ ] #3 onStatusChange callbacks run only for tasks whose status actually changes, as upstream's moveTasksToStatus and the extension's StatusCallbackRunner do; a selected card already in the target status only moves
- [ ] #4 Read-only tasks in a selection are handled as upstream does or excluded with feedback
- [ ] #5 Playwright and CDP tests cover selecting, moving a mixed-status selection and the written files; bun run test, lint, typecheck, test:playwright and test:cdp pass
<!-- AC:END -->
