---
id: TASK-179
title: 'Identify checklist items by position, as upstream does, not by their #N number'
status: Done
assignee: []
created_date: '2026-12-14T03:34:00Z'
updated_date: '2026-12-14T14:01:00Z'
labels:
  - upstream-parity
dependencies:
  - TASK-177
modified_files:
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/sectionScanner.ts
  - src/core/types.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TaskPreviewViewProvider.ts
  - src/webview/components/task-detail/Checklist.svelte
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/components/tasks/CompactTaskDetails.svelte
  - src/webview/components/tasks/TaskPreviewView.svelte
  - src/test/unit/BacklogParser.test.ts
  - src/test/unit/BacklogWriter.test.ts
  - src/test/unit/TaskPreviewViewProvider.test.ts
  - src/test/unit/upstreamTaskFormat.test.ts
  - e2e/task-detail.spec.ts
  - e2e/task-preview.spec.ts
  - AGENTS.md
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
- [x] #1 Upstream's item numbering and addressing (parser, CLI check/uncheck, web UI) is researched and written down in the task notes
- [x] #2 Two items in one checklist with the same #N can be shown and toggled independently, or the behavior is documented as matching upstream
- [x] #3 The webview never renders duplicate keys for checklist items
- [x] #4 A toggle or inline edit that the view sent before a refresh never changes a different item than the one the user clicked or edited
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Upstream v1.57.4 research (src/markdown/structured-sections.ts, src/core/backlog.ts, src/web/components/TaskDetailsModal.tsx):
- Parser: the task's items come from parseAllCriteria / parseAllChecklistItems, which number items by position (index = i + 1). The `#N` written is dropped from the text in marked sections and ignored for numbering. (parseChecklist, which does read `#N`, is not what the task model uses.)
- CLI and MCP: `--check-ac N` / acceptanceCriteriaCheck find the item whose positional index is N (updateTask's toggleCriteria), set it, and save. The serializer rewrites the list only when checklistItemsEqual (index, checked, text, by position) finds a change; composeChecklistBody then writes `#1..#n` in order. Removing an item renumbers the rest.
- Web UI: items are keyed by c.index (positional), shown as `#${c.index}`, and toggled with acceptanceCriteriaCheck [index].
- So duplicate and missing `#N` never matter upstream: two items written `#1` are items 1 and 2.

Change: the parser numbers items by position; the toggle flips the checkbox of the item at that position, counted as the parser counts (same section range, other-family example blocks skipped). The writer's checklist comparison (the skip for unchanged lists and the read-back guard) compares by position, as checklistItemsEqual does, so a save that only renumbers a list leaves it as written. The webview already keys by item.id and renumbers by position on add and delete, so its keys are now unique with no webview change.

Kept divergence: a toggle flips only that line's checkbox, where upstream's save rewrites the whole list renumbered `#1..#n`. That keeps a toggle's diff to one character plus updated_date, as before.

TASK-176 folded in: the positional toggle reaches every item the parser shows, including legacy items without `#N` and indented items. Filed TASK-181 for the remaining difference: the parser reads more lines as items than upstream's pattern does (indented, uppercase X, unspaced).

Local Codex review (2 x P2): with position as the ID, a list that changes on disk before the view refreshes could make a click or an inline edit hit another item (the old #N lookup was stable when numbers were). Fixed: both views send the item's text with toggleChecklistItem (itemText), and the writer flips nothing when the item at that position has other text. Checklist.svelte remembers the edited item's text and saves to the item at that position with that text, else the first item with that text, else drops the edit (the item is gone or changed on disk). Upstream's web UI has the same race; these guards don't change the file format. Tests: two writer tests, provider pass-through, and a Playwright test that reorders the list mid-edit (it fails with the old lookup).

Second local Codex pass (4 x P2), all fixed: (1) an edit whose text named two items could move to the other one after a rename on disk: it now moves only when its original text was unique; (2) the editor stayed drawn on the old row after a reorder: the edited item is resolved on every refresh and the editor renders on its row (moving it blurs the input, which saves the edit to that item); (3) clicking the edited item's checkbox saved the edit on blur first, so the toggle named stale text and was refused: mousedown on that checkbox no longer ends the edit; (4) two items with the same text could swap unnoticed: the toggle also carries the checked state, and the writer refuses when either differs. Tests: a writer test for the checked state, and Playwright tests for the reorder, the ambiguous rename and the checkbox click; each failed without its fix.

Third local Codex pass. Fixed (3 x P2): (1) an edit could resolve against another task that loaded with the same item text at another position, and the blur on the moved input saved the draft there (shared DoD defaults make that plausible): the edit now records its task and resolves to nothing in another; (2) clicking the edited item's checkbox, then pressing Enter, saved the list with the old state and undid the toggle: that click now saves the text and the new state in one updateField; (3) same-text items swapping on disk could keep the edit on the wrong one: the edit also records the item's checked state, and a non-unique text never relocates. Playwright tests for each; all three failed before the fix. Declined (P3): a refresh landing between pointer-down and click on a checkbox reuses the button for the item now at that position. The window is one click long, upstream's web UI has the same race with no guard, and the writer's text/state check already refuses a stale toggle in the more likely case.

Fourth local Codex pass. Fixed (2 x P2, both from the previous round): clicking the edited item's checkbox with the text unchanged rewrote the whole list (renumbering, indentation): it now closes the editor and sends a plain toggle; a toggle right after saving a rename, before the view refreshed, named the old text and was refused: the view remembers the rename it saved and names that text until the refresh shows it. Playwright tests for both; each failed before the fix. Declined (P2): the detail view's toggle carries no task ID, so a click during a task switch can reach the incoming task. That race predates this branch and applies to every detail-view field edit; the new text/state check makes a wrong-task toggle rarer than the old #N lookup did, where any task with that #N matched. Worth its own task if it matters.

Remote Codex review on PR #46 (1 x P2), fixed: the saved rename that a toggle names was never cleared, so after the text changed back elsewhere every click on that item was refused. It now holds only while the view shows the list it was saved against; a refresh brings a new list and ends it. Playwright test 'a refresh ends the saved rename...' failed before the fix.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Checklist items are identified by their position in the list, as upstream does, instead of by the `#N` written in the line.

- Parser: item IDs are positions, so two items written `#1` are items 1 and 2 and the webview never gets duplicate keys.
- Toggle: flips only the checkbox of the item at that position, counted as the parser counts. It now also reaches legacy items without `#N` and indented items (TASK-176).
- Save: checklists compare by position, as upstream's checklistItemsEqual does, so a save that only renumbers a list leaves the file as written. The earlier test that pinned the opposite (from the #id model) now expects this.
- One helper, sectionScanner.checklistItemLines, lists a checklist's items for the parser, the toggle, the merge and both save comparisons, so they cannot count differently.
- Stale views: a toggle carries the item's text and checked state and is refused when the item at that position differs. An inline edit follows its item across refreshes of the same task and is dropped when it can't be found for sure. Clicking the edited item's checkbox saves the edit and the toggle together (or toggles plainly when the text is unchanged), and a toggle right after a rename names the saved text.
- AGENTS.md documents the model.

Tests: unit tests for positional numbering, toggles (duplicate, out-of-order, missing and indented numbers; example blocks; out-of-range; stale text or state), renumber-only saves and provider pass-through; Playwright tests for each stale-view case. bun run test (1264), lint, typecheck and the task-detail/task-preview Playwright specs (135) pass; the write comparison against upstream still shows 0 bad.

Follow-up: TASK-181 (read item lines with upstream's narrower pattern).
<!-- SECTION:FINAL_SUMMARY:END -->
