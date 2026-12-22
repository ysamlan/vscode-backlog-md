---
id: TASK-184.2
title: Protect task Q&A and adjacent Markdown sections during edits
status: To Do
assignee: []
created_date: '2026-12-22T14:07:19Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/task-questions.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/structured-sections.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-comment.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:19Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
sectionScanner and BacklogWriter share section boundaries for 1.x. A real 2.x Questions & answers block can be absorbed by an unmarked section. BACK-1075 also changed how examples and real comments are distinguished. Cover the format before adding controls.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Parse numbered questions, quoted messages, authors, timestamps, answers and pending or published decision links. Preserve unanswered and orphaned links.
- [ ] #2 Separate real question and comment blocks from examples inside fenced code and other managed sections. Test legacy text, blank bodies, CRLF and reserved markers.
- [ ] #3 An unrelated save or checklist toggle preserves Q&A, comments and surrounding prose. If malformed or ambiguous markers would lose content, report the problem and leave the file unchanged.
- [ ] #4 Exercise both formats with scanner and writer tests, including upstream fixtures and a 2.0.5 CLI read of a saved copy.
<!-- AC:END -->
