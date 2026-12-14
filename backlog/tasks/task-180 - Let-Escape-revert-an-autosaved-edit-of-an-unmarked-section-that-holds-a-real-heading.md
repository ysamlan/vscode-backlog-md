---
id: TASK-180
title: >-
  Let Escape revert an autosaved edit of an unmarked section that holds a real
  ## heading
status: Done
assignee: []
created_date: '2026-12-14T03:34:00Z'
updated_date: '2026-12-14T17:58:00Z'
labels:
  - writer
dependencies:
  - TASK-177
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-177 ported upstream's mustKeepLegacySection rule. Rewriting an unmarked text section whose text holds a real `##` heading is refused unless the new text keeps the old text at its start. With the editor's one-second autosave, that breaks Escape. A user appends to such a section, the append autosaves, and then Escape (MarkdownEditor.svelte) sends the original text back. The original doesn't start with the autosaved text, so the revert is refused and the append stays on disk. The user sees an error; nothing is lost.

Options to weigh:
- Don't autosave such sections until editing ends.
- Let the writer accept a revert to the text the editing session started from, if it still holds the heading.
- Have the editor offer to add section markers first.

Cover the choice with a debounce/revert test.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Pressing Escape after an autosaved append to an unmarked section with a real ## heading restores the original text on disk
- [x] #2 The heading safeguard still refuses an edit that would drop text after the heading
- [x] #3 A test covers autosave followed by an Escape revert for such a section
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Upstream v1.57.4's web editor (TaskDetailsModal) writes only on Save, and cancelling discards, so upstream never writes an append it would then need to take back. The extension autosaves after a second, so the fix is ours to choose.

Chosen: the writer accepts a revert to the text the editing session started from (option 2), flagged as such.
- MarkdownEditor's Escape calls onUpdate(original, true); TaskDetail sends `revert: true` on the updateField message; TaskDetailProvider passes `{ revert: true }` to BacklogWriter.updateTask (and on Overwrite Anyway after a conflict).
- In replaceSectionText's mustKeepLegacySection branch, a revert is accepted when the section's current text starts with the revert text (keepsLegacyText(old, text)). Every autosave in the session kept the starting text (otherwise it was refused), so a revert only drops what the session added. The section stays unmarked, so the original bytes come back.
- Not chosen: holding autosave for such sections (a panel closed or switched mid-edit would lose the whole session's typing, since MarkdownSection suppresses saves across a task switch), or prompting to add markers (more UI for a rare case).

Found while writing the Playwright test: Escape called editor.setContent after clearing the debounce, and setContent fires a change event, so the editor queued a save and onDestroy then flushed a second, plain save of the original text. That save is now dropped by restoring the content before clearing the pending save.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Escape now reverts an autosaved edit of an unmarked text section that holds a real `##` heading.

- The editor's Escape save is marked as a revert (`revert: true` on updateField, `{ revert: true }` to BacklogWriter.updateTask).
- The heading safeguard accepts a revert when the section's current text starts with it, and writes the section unmarked, so the file goes back to its original bytes. Any other save that drops text after the heading is still refused, as upstream's mustKeepLegacySection does. A revert that isn't such a start is refused too.
- Escape no longer queues a second, plain save after the revert: TinyMDE's setContent fired a change event after the debounce was cleared.
- AGENTS.md documents the exception. Upstream writes on Save only, so it has no autosave to take back.

Tests: writer tests for autosave then revert restoring the file, and for refusing a revert that isn't the section's start; a provider test that passes the flag through; a Playwright test that Escape after an autosave posts a single updateField with `revert: true` and the original text. 1287 unit tests, lint, typecheck, and 310 Playwright tests pass.
<!-- SECTION:FINAL_SUMMARY:END -->
