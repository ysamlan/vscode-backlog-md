---
id: TASK-184.1
title: Detect Backlog data versions per project without upgrading files
status: To Do
assignee: []
created_date: '2026-12-22T14:07:18Z'
updated_date: '2026-12-22T14:25:48Z'
field_updated_at:
  content: '2026-12-22T14:25:48.119Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/upgrade-v1.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/file-system/config-serialization.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/test/cli-upgrade-v1.test.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:19Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogParser, resolveBacklogDirectory and initBacklog currently assume 1.x. In 2.x, projects lists child folders and the old task project category has moved to labels. Upstream 2.0.5 stamps v2.0.2. Reading with the CLI itself can change user files.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Resolve format per root and refresh it when either root or folder config changes. Cover numeric 2, v2.0.2, unprefixed versions, unmarked 1.x, early unmarked 2.x, invalid config and unknown future formats.
- [ ] #2 Keep 1.x project categories readable and writable. In 2.x never write a task project category or offer child paths as categories. Preserve old metadata on unrelated edits.
- [ ] #3 No CLI call or disk mutation during discovery. Give ambiguous projects an explicit choice before format-sensitive writes. Neither completed/ nor agent instructions alone determine format.
- [ ] #4 Keep existing 1.x fixtures unchanged. Add isolated 2.0.5 and mixed-root tests including open, reload, edit and no-op round trips without the CLI installed.
- [ ] #5 Until a 2.x operation passes its compatibility tests, prevent the extension from using the 1.x writer for it. Explain the limitation and leave files untouched. Verify that normal 1.x writes still work.
<!-- AC:END -->
