---
id: TASK-184.1
title: Detect Backlog data versions per project without upgrading files
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:18Z'
updated_date: '2026-12-22T14:39:05Z'
field_updated_at:
  status: '2026-12-22T14:39:05.462Z'
  assignee: '2026-12-22T14:28:37.073Z'
  content: '2026-12-22T14:39:05.462Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/upgrade-v1.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/file-system/config-serialization.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/test/cli-upgrade-v1.test.ts
modified_files:
  - src/core/BacklogCli.ts
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/FileWatcher.ts
  - src/core/initBacklog.ts
  - src/core/resolveBacklogDirectory.ts
  - src/core/types.ts
  - src/extension.ts
  - src/providers/TaskCreatePanel.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TasksController.ts
  - src/test/cdp/cross-view.test.ts
  - src/test/unit/BacklogCli.test.ts
  - src/test/unit/BacklogWriter.test.ts
  - src/test/unit/TaskCreatePanel.test.ts
  - src/test/unit/TaskDetailProvider.test.ts
  - src/core/projectFormat.ts
  - src/test/unit/projectFormat.test.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:19Z'
    status: To Do
  - at: '2026-12-22T14:28:37Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T14:39:05Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4, 5]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogParser, resolveBacklogDirectory and initBacklog currently assume 1.x. In 2.x, projects lists child folders and the old task project category has moved to labels. Upstream 2.0.5 stamps v2.0.2. Reading with the CLI itself can change user files.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Resolve format per root and refresh it when either root or folder config changes. Cover numeric 2, v2.0.2, unprefixed versions, unmarked 1.x, early unmarked 2.x, invalid config and unknown future formats.
- [x] #2 Keep 1.x project categories readable and writable. In 2.x never write a task project category or offer child paths as categories. Preserve old metadata on unrelated edits.
- [x] #3 No CLI call or disk mutation during discovery. Give ambiguous projects an explicit choice before format-sensitive writes. Neither completed/ nor agent instructions alone determine format.
- [x] #4 Keep existing 1.x fixtures unchanged. Add isolated 2.0.5 and mixed-root tests including open, reload, edit and no-op round trips without the CLI installed.
- [x] #5 Until a 2.x operation passes its compatibility tests, prevent the extension from using the 1.x writer for it. Explain the limitation and leave files untouched. Verify that normal 1.x writes still work.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Start with temporary mixed projects and failing read, reload and write tests. Resolve the marker and ambiguous legacy data independently per project. Refresh for both config locations. Guard all unported writer operations, retain normal 1.x behavior and provide an explicit project choice. Verify no migration, get independent review and run full CI.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Independent review found draft disposal, nested custom roots, configuration races and dependent records. Fixed and re-reviewed each path. Checked a refused card move in a real VS Code host with a byte comparison. Local proof is in tmp/proof-184.1/demo.md.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Detection covers both config locations, numeric and semantic markers, ambiguous early records and unsupported versions. Normal 1.x edits still work. Unported operations on 2.x are read-only pending their respective follow-ups. Full CI and doctor passed.
<!-- SECTION:FINAL_SUMMARY:END -->
