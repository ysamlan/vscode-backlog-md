---
id: TASK-184.2
title: Protect task Q&A and adjacent Markdown sections during edits
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:19Z'
updated_date: '2026-12-22T15:04:42Z'
field_updated_at:
  status: '2026-12-22T15:04:42.639Z'
  assignee: '2026-12-22T14:48:52.414Z'
  content: '2026-12-22T15:04:42.640Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/task-questions.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/structured-sections.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-comment.ts
modified_files:
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/projectFormat.ts
  - src/core/sectionScanner.ts
  - src/core/types.ts
  - src/core/taskQuestions.ts
  - src/test/unit/fixtures/task-questions-2.0.5.md.txt
  - src/test/unit/taskQuestions.test.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:19Z'
    status: To Do
  - at: '2026-12-22T14:48:52Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T15:04:42Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
sectionScanner and BacklogWriter share section boundaries for 1.x. A real 2.x Questions & answers block can be absorbed by an unmarked section. BACK-1076 also changed how examples and real comments are distinguished. Cover the format before adding controls.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Parse numbered questions, quoted messages, authors, timestamps, answers and pending or published decision links. Preserve unanswered and orphaned links.
- [x] #2 Separate real question and comment blocks from examples inside fenced code and other managed sections. Test legacy text, blank bodies, CRLF and reserved markers.
- [x] #3 An unrelated save or checklist toggle preserves Q&A, comments and surrounding prose. If malformed or ambiguous markers would lose content, report the problem and leave the file unchanged.
- [x] #4 Exercise both formats with scanner and writer tests, including upstream fixtures and a 2.0.5 CLI read of a saved copy.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Generate a disposable Q&A fixture and compare both release tags. Exercise question numbering, examples, malformed markers, mixed legacy sections and adjacent edits. Preserve Q&A on round trips, check with 2.0.5 and keep public 2.x mutations guarded until history is implemented. Review and run CI.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Independent review found cross-fence marker pairs, indented headings, unclosed fences and an over-broad guard. Added regressions and verified the fixes on re-review. Unit tests, lint, typecheck, doctor and local CI passed. The pinned CLI read both questions and an edited checklist from a disposable copy, verified with Showboat. Enabling marked 2.x writes and its stricter input validation follows in TASK-184.3.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Read numbered questions, answers and pending or published decision references. Protect adjacent legacy sections, comments and code samples when changing text or toggling a checklist. Preserve malformed tasks for browsing and report unsafe writes.
<!-- SECTION:FINAL_SUMMARY:END -->
