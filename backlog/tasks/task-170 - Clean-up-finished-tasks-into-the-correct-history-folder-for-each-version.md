---
id: TASK-170
title: Clean up finished tasks into the correct history folder for each version
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-22T14:09:57Z'
field_updated_at:
  content: '2026-12-22T14:09:57.477Z'
labels: []
dependencies:
  - TASK-167.4
  - TASK-184.4
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.57.0
  - TASK-167.3
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/backlog.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/cleanup-age.ts
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Preview cleanup of tasks that are still in the final configured status. Upstream 1.57.4 archives finished work. The 2.0.5 cleanup command moves it to Completed. Reuse the version-aware single-task action from TASK-184.4. Compare the two tagged versions of src/utils/cleanup-age.ts and src/core/backlog.ts, including age choices, subtasks and stale previews.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A cleanup command and Tasks view action preview eligible board records by final status and age. Show the version-specific destination before confirmation.
- [ ] #2 Re-check each selected task and report stale or skipped records. Move still-eligible tasks through the existing archive flow to archive/tasks/ in 1.x and completed/ in 2.x. Keep IDs and links.
- [ ] #3 Age choices, including 'any age', match upstream
- [ ] #4 Unit tests cover which tasks qualify and a stale preview (a listed task reopened before confirming is not archived); Playwright tests cover the dialog; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
