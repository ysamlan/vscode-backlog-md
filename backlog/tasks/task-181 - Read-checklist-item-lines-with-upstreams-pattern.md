---
id: TASK-181
title: Read checklist item lines with upstream's pattern
status: To Do
assignee: []
created_date: '2026-12-14T13:14:00Z'
labels:
  - upstream-parity
dependencies:
  - TASK-179
priority: low
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Found while doing TASK-179. The extension's CHECKLIST_ITEM_PATTERN (src/core/BacklogParser.ts) matches each trimmed line with `^-\s*\[([ xX])\]\s*(?:#(\d+)\s+)?(.+)$`. That makes these lines items too: indented ones, `[X]` with an uppercase X, `-[ ]` with no space, and `- [ ]#1` with no space after the number. It also drops a `#N ` prefix from the text even in unmarked sections.

Upstream v1.57.4's parseChecklistBody (src/markdown/structured-sections.ts) reads only unindented `- [ ] ` / `- [x] ` lines: lowercase x, exactly one space. In a marked section it drops `#N `; in an unmarked (legacy) one it keeps `#N ` as part of the text. Its composeChecklistBody likewise rewrites only those lines, and leaves the others as text. So an item the extension shows (and since TASK-179 can toggle) may not exist for the CLI or web UI.

Decide with the user whether to match upstream's pattern. It would hide lines users now see as items. If yes, the parser, the writer's checklistItems comparison and the toggle should all use the one pattern.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Upstream's item pattern (marked and unmarked) is compared line by line with the extension's, and the differences are listed in the task notes
- [ ] #2 The user decides whether the extension reads items with upstream's pattern
- [ ] #3 If it does: the parser, the writer's checklist comparison and the toggle share that pattern, with tests for indented, uppercase-X and unspaced lines
<!-- AC:END -->
