---
id: TASK-184.7
title: Read 2.x document labels and plain Markdown files without altering them
status: To Do
assignee: []
created_date: '2026-12-22T14:07:21Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/document-file.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/parser.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/document-adoption.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:21Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogParser and BacklogWriter use typed documents with tags. Upstream now also lists files without IDs, supports exclusion, and classifies documents with labels. An ordinary README must be addressable even when a different folder has the same filename.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Use labels in 2.x and retain 1.x tags and type. Preserve mixed or unknown fields including source_project, source_document and promotion_pending on unrelated edits.
- [ ] #2 Identify unmanaged Markdown by relative path and derive its title from metadata, a level-one heading or filename. Respect exclude-from-backlog and reserve any existing ID. Do not add IDs while browsing.
- [ ] #3 Test nested duplicate filenames, BOM and CRLF, comments, thematic breaks, malformed headers and archived IDs. Validate path lookup through the Docs tab and detail panel.
- [ ] #4 Unit fixtures verify round trips and lack of writes on read. Playwright covers opening and filtering managed and unmanaged documents.
<!-- AC:END -->
