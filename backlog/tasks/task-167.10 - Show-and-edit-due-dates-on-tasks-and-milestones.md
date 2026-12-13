---
id: TASK-167.10
title: Show and edit due dates on tasks and milestones
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-13T16:33:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.51.0
parent_task_id: TASK-167
priority: medium
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream v1.51 (89aae73b) added `due_date` to tasks and milestones across CLI, TUI, web and MCP. TASK-167.2 made the extension read and write a task's `due_date` (a calendar day, refused when invalid), but no UI shows or edits it, and milestone due dates are neither shown nor editable. Upstream's milestones page sets a due date when a milestone is created and changes or clears it afterwards (v1.57.4 `src/web/components/MilestonesPage.tsx` around lines 216 and 322).

Research upstream first (AGENTS.md behavior alignment policy): at the `v1.57.4` tag, look at how the web task card, task details modal and milestones page display due dates (format, overdue styling, sorting), how the milestones page edits them, and how milestone `due_date` is stored and read (`src/core/milestones.ts`, milestone serialization). Milestone editing may share a surface with TASK-171 (rename and remove milestones); whichever ships first builds it.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Task detail has a due-date control that sets and clears due_date, written as 'YYYY-MM-DD' and validated by the existing writer
- [ ] #2 Kanban cards and list rows show a task's due date as upstream does, including any overdue or due-soon styling upstream uses
- [ ] #3 Milestone due dates are read and shown wherever milestones are listed (dashboard, milestone grouping), as upstream does
- [ ] #4 A milestone's due date can be set when the milestone is created and changed or cleared afterwards, stored in the milestone file as upstream stores it
- [ ] #5 Due dates display as calendar days with no timezone shift
- [ ] #6 Unit and Playwright tests cover display, editing, clearing and invalid input for tasks and milestones; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
