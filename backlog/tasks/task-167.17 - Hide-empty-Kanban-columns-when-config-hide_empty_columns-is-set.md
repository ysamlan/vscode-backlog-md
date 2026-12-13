---
id: TASK-167.17
title: Hide empty Kanban columns when config hide_empty_columns is set
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-13T16:33:00Z'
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
Adopted in TASK-167.3. Upstream v1.48 (17ca0bfd) added config `hide_empty_columns`: when true, the board hides status columns with no tasks. While a card is being dragged, upstream reveals the hidden columns again so they stay drop targets (v1.57.4 `src/web/components/Board.tsx` around lines 521-551, covered by `src/test/web-board-drag-hidden-columns.test.tsx`).

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/web/components/Board.tsx`, `src/web/utils/board-column-visibility.ts` if present, `src/types/index.ts` and `src/file-system/operations.ts` for the config key, its default, whether emptiness is judged before or after filters and milestone grouping, and the timing of the drag reveal.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 config.yml hide_empty_columns is parsed (default false, as upstream)
- [ ] #2 When true, Kanban status columns with no tasks are hidden, judged the way upstream judges them (filters, milestone grouping)
- [ ] #3 While a card is dragged, hidden columns are shown again and accept the drop, as upstream does; they hide again when the drag ends
- [ ] #4 When false or absent, the board is unchanged
- [ ] #5 AGENTS.md config reference lists hide_empty_columns
- [ ] #6 Unit tests for config parsing and Playwright tests for both settings and for dropping onto a column hidden before the drag; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
