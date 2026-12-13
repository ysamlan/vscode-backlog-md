---
id: TASK-167.17
title: Hide empty Kanban columns when config hide_empty_columns is set
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.48.0
parent_task_id: TASK-167
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream v1.48 (17ca0bfd) added config `hide_empty_columns`: when true, the board hides status columns with no tasks. A hidden column cannot be a drop target, the same tradeoff as upstream.

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/web/components/Board.tsx`, `src/types/index.ts` and `src/file-system/operations.ts` for the config key, its default, and whether emptiness is judged before or after filters and milestone grouping.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 config.yml hide_empty_columns is parsed (default false, as upstream)
- [ ] #2 When true, Kanban status columns with no tasks are hidden, judged the way upstream judges them (filters, milestone grouping)
- [ ] #3 When false or absent, the board is unchanged
- [ ] #4 AGENTS.md config reference lists hide_empty_columns
- [ ] #5 Unit tests for config parsing and Playwright tests for both settings; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
