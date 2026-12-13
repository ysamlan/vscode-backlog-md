---
id: TASK-167.8
title: Show an acceptance-criteria progress ring on task cards
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.54.0
parent_task_id: TASK-167
priority: medium
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream's web cards and task list show a small ring for acceptance-criteria progress (v1.51 bd5108d7), placed in the card header (v1.52 97c45b75) and shown in every status (v1.54 bd0febe7).

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/web/components/AcceptanceCriteriaProgress.tsx`, `src/web/components/TaskCard.tsx`, `src/web/components/TaskList.tsx` for when the ring is shown, its label, and the complete state. Use an inline SVG consistent with the extension's Lucide-style icons and theme variables.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Kanban cards and list rows show a progress ring for checked versus total acceptance criteria, in every status, as upstream does
- [ ] #2 No ring is shown for tasks without acceptance criteria
- [ ] #3 The ring has an accessible label and a tooltip such as '2 of 5 acceptance criteria'
- [ ] #4 The ring uses VS Code theme colors and reads in light and dark themes
- [ ] #5 Playwright tests cover empty, partial and complete states; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
