---
id: TASK-189
title: Adopt a plain Markdown document as a managed Backlog record on request
status: To Do
assignee: []
created_date: '2026-12-22T14:10:28Z'
labels: []
dependencies:
  - TASK-184.7
  - TASK-184.9
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/document-adoption.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/document-file.ts
  - TASK-184
priority: low
type: feature
workflow_history:
  - at: '2026-12-22T14:10:28Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Opening a Markdown document by path is covered by TASK-184.7. A separate explicit action can let users assign IDs so those documents can be referenced by ID. Account for upstream auto_assign_document_ids without enabling it silently.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Show the selected path and proposed change. Avoid adding metadata to files just because the extension read a folder. Refuse excluded, external, ambiguous, read-only or concurrently changed files.
- [ ] #2 Use a safe project-scoped ID. Preserve the filename, comments, unknown fields, relative links, body, BOM and line endings. Do not adopt an existing ID twice.
- [ ] #3 Test preview, cancel, apply and stale revisions on temporary projects including multiple worktrees and duplicate filenames. Confirm CLI and extension agree on the resulting document.
<!-- AC:END -->
