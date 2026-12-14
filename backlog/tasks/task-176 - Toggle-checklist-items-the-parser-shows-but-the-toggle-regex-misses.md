---
id: TASK-176
title: Toggle checklist items the parser shows but the toggle regex misses
status: Done
assignee: []
created_date: '2026-12-13T20:24:00Z'
updated_date: '2026-12-14T13:15:00Z'
labels:
  - writer
dependencies: []
references:
  - src/core/BacklogWriter.ts
  - src/core/BacklogParser.ts
  - TASK-174
priority: low
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Found in TASK-174's /simplify altitude review. `BacklogWriter.toggleChecklistItem` finds an item with `^(- \[)([ xX])(\]\s*#N\s+.*)$`: unindented, with an explicit `#N`. `BacklogParser.parseChecklistItem` trims each line and falls back to the item's position when there is no `#N`. So an indented item, or a legacy item without `#N` (both shown in the UI), can't be toggled: the click changes nothing.

Check upstream v1.57.4 first (AGENTS.md behavior alignment policy): its checklist parsing in `src/markdown/structured-sections.ts` (`parseChecklistBody` reads `#N` only in marked sections, and unnumbered items in legacy ones), and how its toggle or check commands find an item. Then make the toggle pick an item by the same rule the parser uses, over the same section range (`findChecklistSectionRange` now shares the parser's section scan).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Every checklist item the parser shows can be toggled, including legacy items without #N and items the parser reads after trimming indentation, or the parser stops showing items the toggle cannot reach, following upstream v1.57.4
- [x] #2 Toggling never changes an item in another section or outside the checklist's section
- [x] #3 Unit tests cover an unnumbered legacy item and an indented item; bun run test, lint and typecheck pass
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Done as part of TASK-179 (same branch and PR). Upstream reads only unindented lowercase `- [ ]`/`- [x]` items and addresses them by position. The toggle now picks the item at its position, counted over the same section range and lines as the parser (other-family example blocks skipped). So every item the parser shows, including legacy items without #N and indented ones, can be toggled, and only within its own checklist section. Tests: 'toggles a legacy item without #N (TASK-176)' and 'toggles an indented item the parser shows (TASK-176)' in BacklogWriter.test.ts. Whether the parser should instead stop showing items upstream doesn't read is TASK-181.
<!-- SECTION:NOTES:END -->
