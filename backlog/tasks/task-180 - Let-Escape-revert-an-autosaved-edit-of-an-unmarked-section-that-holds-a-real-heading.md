---
id: TASK-180
title: >-
  Let Escape revert an autosaved edit of an unmarked section that holds a real
  ## heading
status: To Do
assignee: []
created_date: '2026-12-14T03:34:00Z'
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
- [ ] #1 Pressing Escape after an autosaved append to an unmarked section with a real ## heading restores the original text on disk
- [ ] #2 The heading safeguard still refuses an edit that would drop text after the heading
- [ ] #3 A test covers autosave followed by an Escape revert for such a section
<!-- AC:END -->
