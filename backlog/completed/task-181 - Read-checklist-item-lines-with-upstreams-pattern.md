---
id: TASK-181
title: Read checklist item lines with upstream's pattern
status: Done
assignee: []
created_date: '2026-12-14T13:14:00Z'
updated_date: '2026-12-14T16:29:00Z'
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
- [x] #1 Upstream's item pattern (marked and unmarked) is compared line by line with the extension's, and the differences are listed in the task notes
- [x] #2 The user decides whether the extension reads items with upstream's pattern
- [x] #3 If it does: the parser, the writer's checklist comparison and the toggle share that pattern, with tests for indented, uppercase-X and unspaced lines
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Line-by-line comparison with upstream v1.57.4 (src/markdown/structured-sections.ts), checked by running upstream's own AcceptanceCriteriaManager:

| Line | Before (extension) | Upstream parseChecklistBody |
|---|---|---|
| `- [ ] #1 Foo`, marked | item `Foo` | item `Foo` |
| `- [ ] #1 Foo`, unmarked | item `Foo` | item `#1 Foo` (legacy pattern keeps #N) |
| `  - [ ] Foo` (indented) | item | text |
| `- [X] Foo` | item, checked | text; any AC/DoD edit is refused: Invalid ... checkbox mark in row "- [X] Foo". Use [ ] or [x]. (assertValidChecklistMarks) |
| `-[ ] Foo`, `- [ ]Foo`, `- [x]#2 Foo` | item | text |
| `- [ ]  #4 Foo` (two spaces), marked | item `Foo` | item ` #4 Foo` |
| `- [ ] Foo  ` | item `Foo` (trimmed) | item `Foo  ` (untrimmed) |

Upstream's save of an unmarked `- [ ] #1 Foo` list writes `- [x] #1 #1 Foo` inside markers, which reads back as `#1 Foo`. Its composeChecklistBody matches item lines trimmed, so it treats an indented `  - [ ] x` as an item slot and drops it when no item is left for it.

Decision (user, 2026-12-14): match upstream's item pattern, per the standing "match upstream, not more accurate" guidance, including keeping #N in unmarked lists' text.

Change: sectionScanner.parseChecklistLine / checklistItemLines use upstream's two patterns (marked, legacy), selected by whether the section has its markers; text is untrimmed (a CR is dropped, as upstream reads LF). The parser, the toggle, mergeChecklist and both writer comparisons pass the section's marked state; submitted text is read as marked, since a saved checklist always gets markers. So the editor sending `- [ ] #1 #1 Foo` for a shown `#1 Foo` is an unchanged list, and a changed one is written as upstream writes it.

Added upstream's invalid-mark guard: sectionScanner.invalidChecklistMark finds a `- [?] ` row with another mark in the checklist section (code fences, raw HTML and other families' blocks skipped, as upstream skips them); toggleChecklistItem and a changed AC/DoD save throw upstream's message. Divergences: upstream doesn't check a DoD set, and checks an AC set even when unchanged; here every changed checklist save is checked and an unchanged one is a no-op.

Kept divergence: a save keeps every line the parser reads as text, including an indented checkbox line that upstream's composer drops. Documented in the scanner header and AGENTS.md.

Tests: parser (upstream item form, legacy #N text, CRLF); writer (indented line not counted, invalid-mark refusal for toggle and save, marks in a fence or another family's block skipped, unmarked numbered list saved as upstream and left alone when unchanged). Updated tests that pinned the old rule (uppercase X item, unmarked texts without #N, indented legacy item deletion). The write comparison against upstream is unchanged (seeds 5 and 17: 0 bad; refusals equal to main's).

Local Codex review, pass 1 (2 x P2), both fixed: (1) adding a section after an unmarked list whose last item ends in spaces trimmed them (insertSection's trailing-whitespace strip), so the untrimmed item text changed and the read-back check refused the save: the insert now drops trailing blank lines only; (2) the invalid-mark check reused createFenceTracker's CommonMark rules, where a fence ends with its list item; upstream's assertValidChecklistMarks closes a fence only on its closer and tracks list items by marker width. invalidChecklistMark now ports upstream's loop. One small difference remains: an HTML type-1 block (<pre>, <script>...) closes on any of the four end tags (htmlBlockStart, CommonMark) where upstream needs the same tag. Tests for each; all three failed before the fix.

Local Codex review, pass 2. Fixed (P2): an item line ending in a Unicode line separator (U+2028/2029, e.g. pasted into the inline editor) was not an item, so a list save fell back to replacing the whole section and dropped its prose. Upstream matches items with /gm, where `$` matches before such a separator (and before a CR): the item patterns are now multiline too, and an item's offset comes from the match. Fixed (P3): upstream's parseMarkdown trims the body before reading checklists, so the last line of a list that ends the body loses its trailing spaces (and `- [ ]  ` there is no item): checklistSection now ends such a section where its text does, and adding a section after it trims as before (the earlier insert fix applies only where the list is followed by more text). Declined (P2): validating marks again after a merge. Upstream checks only the checklist before the edit, so it has the same case: deleting an item can expose an unindented `- [X]` row that a four-space fence only hid while the list item above it existed. The input is contrived, and refusing the deletion would not leave the list any more editable. Tests for each fix failed before it.

Local Codex review, pass 3 (2 x P2, 1 x P3), all fixed: (1) the pass-2 multiline patterns made part of a line an item (`- [ ] #1 First - [ ] #2 Second` showed First only), and a merge replaces whole lines, so Second was lost. Reverted to whole-line items: a line holding a Unicode line separator is text (documented divergence; upstream's /gm reads it as a line break). The pass-2 problem is fixed at its root instead: mergeChecklist decides the editor sent only items by each line's `- [ ] ` start (hasChecklistItemForm), so a line it can't read back still takes an item's place rather than replace the section; (2) adding a missing checklist after a list that ends the body kept its last item's trailing spaces, which the trimmed read had dropped, so the read-back refused: the append strips them, keeping the line breaks; (3) the invalid-mark check read the whole last line of a list that ends the body, past the trimmed end: it now reads only the section's text. Tests for each failed before the fix.

Local Codex review, pass 4 (1 x P2, 1 x P3), both fixed: (1) the invalid-mark check closed a `<pre>`-style raw HTML block on any of the four end tags (CommonMark, htmlBlockStart), so `<pre>`, `<script>x</script>`, `</pre>`, `- [X] row` let the row through; upstream's matchHtmlBlockStart needs the opening tag's own end tag, and htmlBlockStart now takes that rule for the mark check (this was the small difference noted after pass 1); (2) when a repeated empty heading followed a list, dropping it (closeEmptySection) and the missing-checklist append trimmed the last item's spaces, though the list did not end the body: one helper, textBeforeAdded, now serves insertSection and the append, and trims the last line only when it really ends the body; closeEmptySection drops blank lines only. Tests for each (the insert case already passed and stays as a guard).

Local Codex review, pass 5 (1 x P2), fixed: an item renamed to text holding a pasted U+2028 was kept in the file as text, so it dropped out of the list shown; the read-back check could not see it, since it is no item on either side. The writer now refuses a checklist-editor save (item lines only) where a line would not read back as an item, before the unchanged-list comparison, which could otherwise skip it silently. This replaces the pass-2 merge-in-place test. Test sends a renamed item and an added one; both are refused with nothing written.

Local Codex review, pass 6 (1 x P3), fixed: when the writer refused a checklist save (now also for an item that won't read back), the detail panel kept showing the refused edit and Checklist.svelte kept the rename it remembers for its next toggle, so the next click named text the file doesn't have and was ignored as stale. TaskDetailProvider now re-sends the task after a failed acceptanceCriteria/definitionOfDone save, which shows the file as it is and ends the remembered rename (the existing Playwright test 'a refresh ends the saved rename' covers the webview side). Text fields are left alone, so a refused description autosave keeps what the user typed. Provider unit test for both cases.

Local Codex review, pass 7 (1 x P3), declined: editing an unmarked list that ends the body drops trailing whitespace from the body's last line even when that line is text (say the end of an indented code example), because checklistSection ends such a section where the body's text does. Upstream does the same: it trims the body before reading and writes the trimmed body back (updateChecklistInBody's stripped.trim()). The loss is trailing whitespace at the very end of the file only. Stopped the local review loop here: seven passes, each finding narrower edge cases.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The extension now reads checklist items with upstream v1.57.4's pattern, so the panel shows the same items as the Backlog CLI and web UI.

- An item is an unindented `- [ ] ` or `- [x] ` line (lowercase x, one space). Indented lines, `[X]` and unspaced lines are text. As upstream trims the body before reading, the last line of a list that ends the body is read trimmed.
- In a list without section markers, `#N ` is part of the item's text (`#1 Foo`), as upstream's legacy pattern reads it; saving such a list writes it in markers as `- [ ] #1 #1 Foo`, as upstream's save does, and reads back as shown. Sending back the items shown is an unchanged list.
- A checklist with a `- [X]`-style row refuses toggles and saves with upstream's "Invalid … checkbox mark" error. The check ports upstream's loop, including its code fence and raw HTML rules.
- Saves keep what they don't own: lines the parser reads as text (upstream's writer drops an indented checkbox line), and an item's trailing spaces when a section is added after its list. An editor save whose item would not read back as one (a pasted U+2028) is refused, and the detail panel then shows the file as it is.
- Kept divergences, documented in AGENTS.md and the scanner header: indented checkbox lines kept on save; an item is a whole LF line (a line holding U+2028 is text, where upstream splits it).

Tests: parser, writer and provider tests for each case; older tests that pinned the wider rule were updated. bun run test (1284), lint and typecheck pass; the write comparison against upstream is unchanged (0 bad).
<!-- SECTION:FINAL_SUMMARY:END -->
