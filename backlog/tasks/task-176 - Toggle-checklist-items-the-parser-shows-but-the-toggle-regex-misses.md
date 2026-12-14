---
id: TASK-176
title: Toggle checklist items the parser shows but the toggle regex misses
status: To Do
assignee: []
created_date: '2026-12-13T20:24:00Z'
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
- [ ] #1 Every checklist item the parser shows can be toggled, including legacy items without #N and items the parser reads after trimming indentation, or the parser stops showing items the toggle cannot reach, following upstream v1.57.4
- [ ] #2 Toggling never changes an item in another section or outside the checklist's section
- [ ] #3 Unit tests cover an unnumbered legacy item and an indented item; bun run test, lint and typecheck pass
<!-- AC:END -->
