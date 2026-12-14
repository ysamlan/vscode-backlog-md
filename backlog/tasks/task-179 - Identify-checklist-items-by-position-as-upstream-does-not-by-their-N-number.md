---
id: TASK-179
title: 'Identify checklist items by position, as upstream does, not by their #N number'
status: To Do
assignee: []
created_date: '2026-12-14T03:34:00Z'
labels:
  - upstream-parity
dependencies:
  - TASK-177
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The extension identifies a checklist item by the `#N` written in its line. Toggling item 1 flips every unmasked `- [ ] #1` line in the section (BacklogWriter.toggleChecklistItem), and Checklist.svelte keys items by that number. Upstream v1.57.4 assigns indices by position (parseChecklist / parseAllChecklistItems).

TASK-177 made duplicate numbers more reachable. Upstream ends an unmarked checklist only at an unindented `##` line, so a one-space-indented ` ## Definition of Done` no longer ends the Acceptance Criteria above it. Its items (each starting at #1) now merge into the AC list, two items share #1, and one toggle flips both. Duplicate keys can also break a keyed Svelte each block.

Research upstream first: how its parser, `task edit --check-ac N` and its web UI number and address items, including duplicate and missing `#N`. Then decide whether the extension should address items by position. A test in BacklogWriter.test.ts ('should handle multiple items with same ID gracefully') currently pins "both are toggled".
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Upstream's item numbering and addressing (parser, CLI check/uncheck, web UI) is researched and written down in the task notes
- [ ] #2 Two items in one checklist with the same #N can be shown and toggled independently, or the behavior is documented as matching upstream
- [ ] #3 The webview never renders duplicate keys for checklist items
<!-- AC:END -->
