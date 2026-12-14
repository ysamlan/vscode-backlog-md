---
id: TASK-180
title: >-
  Let Escape revert an autosaved edit of an unmarked section that holds a real
  ## heading
status: Done
assignee: []
created_date: '2026-12-14T03:34:00Z'
updated_date: '2026-12-14T18:34:00Z'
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
Upstream v1.57.4's web editor (TaskDetailsModal) writes only on Save, and cancelling discards, so its mustKeepLegacySection check always compares against the text the editor loaded. The extension autosaves after a second, so each autosave became the new baseline the check compared against.

First version (74d22f8): Escape's save carried a `revert` flag, and the writer accepted it when the section's current text started with it. The /simplify altitude review found that this fixed only one symptom: a typo fix after an autosave (type " More.", wait, Backspace) was refused the same way, because "…More" doesn't start with the autosaved "…More.".

Final design: every save from a text editor carries `base`, the text its editing session started from.
- MarkdownEditor passes originalContent with each autosave, flush, Escape and destroy flush. TaskDetail sends `base` on updateField. TaskDetailProvider passes `{ sectionBases: { [field]: base } }` to BacklogWriter.updateTask, on Overwrite Anyway too.
- replaceSectionText's mustKeepLegacySection branch then requires keepsLegacyText(text, base) && keepsLegacyText(old, base): the new text keeps the session's starting text, and the file still starts with it. That is upstream's one Save against its loaded text. Escape sends the base, so the revert writes the section back unmarked with its original bytes. A save without a base (every other caller) is still checked against the file's text.
- Not chosen: holding autosave for such sections (a panel closed or switched mid-edit would lose the session's typing, since MarkdownSection suppresses saves across a task switch), or prompting to add markers (more UI for a rare case).

Found while writing the Playwright test: Escape called editor.setContent after clearing the debounce. setContent fires a change event, so the editor queued a save, and onDestroy flushed a second save after Escape's. Escape now restores the content before clearing the pending save.

/simplify also: the provider makes one updateTask call (the first version branched), and handleConflict no longer has an unused default.

Local Codex review, pass 1 (two findings, both fixed):
- P1: the base check counted everything after the base as the session's own text. An append from another editor while the panel was open (the file watcher refreshes currentFileHash, so no conflict) would be dropped by the next autosave or Escape, even one adding a `##` heading. Fix: TaskDetailProvider remembers what each session (task file, field, base) last wrote successfully, and passes `{ editSessions: { [field]: { base, written } } }`. The writer checks against the base only while the section's text still equals `written` (or the base, before the first write); otherwise it checks against the file's text, as upstream does. Overwrite Anyway after a conflict passes no session.
- P3: Escape after an autosaved append ending in a newline left an extra blank line, because the kept text was written untrimmed and its newline joined the separator. Fix: the unmarked keep path writes the text trimmed at the end, as upstream's updateStructuredSections trims a section's value.

Local Codex review, pass 2 (two findings, one part fixed, the rest declined):
- P2 memory part, fixed: session records were kept per task file and field for the extension host's lifetime. Now there is one record per field (with its task file), so at most four exist; a session on another file starts with nothing written.
- P1 (a save that merges another editor's text is recorded as the session's own) and P2 (an outside undo, then redo, of exactly a session's text across two sessions): declined. The open editor never loads outside changes mid-session (MarkdownEditor ignores content updates after mount), so its save can only contain another editor's text if the user retypes it. The undo/redo case is equally contrived. Protection against concurrent outside edits goes beyond what any section has today: a marked section's autosave already overwrites outside edits made while it is being edited, because the file watcher refreshes the conflict hash. The heading safeguard is upstream's guard against swallowing a heading, not a concurrency lock, and upstream has no autosave. Pass 1's plausible case (an outside append, then Escape) stays fixed. Local review stopped after pass 2.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Escape, and a typo fix after an autosave, now work in an unmarked text section that holds a real `##` heading.

- Every save from the task panel's text editor carries `base`, the text its editing session started from. TaskDetailProvider remembers what each session last wrote and passes `{ editSessions: { [field]: { base, written } } }` to BacklogWriter.updateTask.
- While the section still holds what the session last wrote, the heading safeguard checks a save against the base, as upstream's one Save checks against the text it loaded. Once someone else changed the section, it checks against the file's text, as upstream does, so another editor's append isn't dropped. Escape sends the base back, and the file returns to its original bytes.
- A save that drops text after the heading is still refused, as upstream's mustKeepLegacySection does.
- Text kept unmarked is trimmed at the end, as upstream trims it, so an autosave ending in a newline adds no blank line.
- Escape no longer queues a second save after its own: TinyMDE's setContent fired a change event after the debounce was cleared.
- AGENTS.md documents the rule.

Tests:
- Writer: an autosave ending in a newline, then a typo fix, then Escape restores the file. The typo fix is refused without a session. After another editor appended, a session's Escape, own-text save or base-dropping save is refused.
- Provider: the session passed to the writer, including after a refused save and for a new session.
- Playwright: each save carries the starting text, and Escape after an autosave posts one save of that text.

1287 unit tests, lint, typecheck, and 310 Playwright tests pass.
<!-- SECTION:FINAL_SUMMARY:END -->
