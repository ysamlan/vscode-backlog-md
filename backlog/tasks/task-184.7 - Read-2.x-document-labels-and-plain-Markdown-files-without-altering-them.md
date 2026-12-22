---
id: TASK-184.7
title: Read 2.x document labels and plain Markdown files without altering them
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:21Z'
updated_date: '2026-12-22T16:49:42Z'
field_updated_at:
  status: '2026-12-22T16:49:42.563Z'
  assignee: '2026-12-22T16:35:43.039Z'
  content: '2026-12-22T16:49:42.563Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/document-file.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/parser.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/document-adoption.ts
modified_files:
  - e2e/content-detail.spec.ts
  - e2e/docs-decisions.spec.ts
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/taskAllocation.ts
  - src/core/taskLocks.ts
  - src/core/types.ts
  - src/providers/ContentDetailProvider.ts
  - src/providers/TasksController.ts
  - src/test/cdp/cross-view.test.ts
  - src/test/cdp/lib/webview-helpers.ts
  - src/test/unit/projectFormat.test.ts
  - src/test/unit/webviewMarkdown.test.ts
  - src/webview/components/content-detail/ContentDetail.svelte
  - src/webview/components/docs/DocumentsList.svelte
  - src/core/contentRecords.ts
  - src/core/modernDocuments.ts
  - src/test/unit/modernDocuments.test.ts
  - package.json
  - bun.lock
  - ThirdPartyNotices.txt
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:21Z'
    status: To Do
  - at: '2026-12-22T16:35:43Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T16:49:42Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogParser and BacklogWriter use typed documents with tags. Upstream now also lists files without IDs, supports exclusion, and classifies documents with labels. An ordinary README must be addressable even when a different folder has the same filename.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Use labels in 2.x and retain 1.x tags and type. Preserve mixed or unknown fields including source_project, source_document and promotion_pending on unrelated edits.
- [x] #2 Identify unmanaged Markdown by relative path and derive its title from metadata, a level-one heading or filename. Respect exclude-from-backlog and reserve any existing ID. Do not add IDs while browsing.
- [x] #3 Test nested duplicate filenames, BOM and CRLF, comments, thematic breaks, malformed headers and archived IDs. Validate path lookup through the Docs tab and detail panel.
- [x] #4 Unit fixtures verify round trips and lack of writes on read. Playwright covers opening and filtering managed and unmanaged documents.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Use the 2.0.5 document selector, Markdown heading and YAML recognition rules. Cover labels, exclusion, exact file paths, malformed or ambiguous IDs, hidden subfolders, BOM and CRLF, metadata-preserving edits and archived reservations. Keep 1.x type and tags. Verify list and detail navigation with Playwright, VS Code and byte-for-byte read checks. Review independently and run all checks.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Verified with 1,484 unit tests, 320 Playwright tests, 16 CDP tests and 4 extension tests. Full CI, lint, typecheck, doctor and Showboat passed. Independent review resolved hidden identity collisions, merged YAML, metadata comments, path-like IDs and test cleanup. The extension skips symlinks and refuses incomplete write inventories. No adoption or new editing controls.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The Docs tab opens ordinary Markdown by exact path and supports 2.x labels. Explicit writes preserve unrelated metadata and reserve stored IDs. Browsing keeps every file unchanged. 1.x type and tag handling remains available.
<!-- SECTION:FINAL_SUMMARY:END -->
