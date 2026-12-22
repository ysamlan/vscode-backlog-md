---
id: TASK-184.15
title: Link governing decisions and documents from task properties
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:08:18Z'
updated_date: '2026-12-22T17:57:02Z'
field_updated_at:
  status: '2026-12-22T17:57:02.657Z'
  assignee: '2026-12-22T17:48:19.212Z'
  content: '2026-12-22T17:57:02.657Z'
labels: []
dependencies:
  - TASK-184.3
  - TASK-184.7
  - TASK-184.8
  - TASK-184.11
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-links.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-references.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/record-reference.ts
modified_files:
  - e2e/task-detail.spec.ts
  - src/core/BacklogWorkspaceManager.ts
  - src/core/BacklogWriter.ts
  - src/extension.ts
  - src/providers/TaskDetailProvider.ts
  - src/test/unit/workspaceProjects.test.ts
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/lib/types.ts
  - src/core/recordLinks.ts
  - src/providers/openRecord.ts
  - src/test/unit/recordLinks.test.ts
  - src/webview/components/task-detail/TaskLinks.svelte
parent_task_id: TASK-184
priority: medium
type: feature
workflow_history:
  - at: '2026-12-22T14:08:19Z'
    status: To Do
  - at: '2026-12-22T17:48:19Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T17:57:02Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The extension treats many references as file paths or URLs. Upstream now has decisions as a dedicated field and distinguishes project records, paths, unknown names and optional Groma references. Reuse TASK-167.11 for inline task mentions.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Open unambiguous document and decision IDs, scoped references and exact paths in the owning project. Keep fragments, safe external links and existing file navigation working.
- [x] #2 Allow adding and removing 2.x governing decisions without rewriting unrelated references. Surface missing, rejected, archived and superseded decisions and link the active successor where known.
- [x] #3 Keep unresolved names and Groma references readable and intact. Never launch a map, infer a file from arbitrary text or guess among duplicate IDs.
- [x] #4 Test same IDs across projects, padded IDs, missing targets, invalid paths, read-only records and saved links with unit and Playwright tests.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Read task references, documentation, modified files and decisions against verified records in the owning project. Open local records in detail, keep fragments and scoped records in the correct file, and leave unrecognized and Groma values readable. Add or remove a decision through a revision-checked 2.x write. Test resolution, read-only views and file preservation with unit, Playwright and real VS Code checks. Run CI and obtain independent review.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Fixed all review findings including opaque decision entries, stale configuration, ambiguous paths and incomplete inventories. Re-review clean. Local CI passed with 1558 unit, 329 browser, 18 CDP and 4 extension tests. Doctor, lint and types passed. Verified VS Code writes in a disposable project with the pinned CLI and Showboat.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added 2.x task property navigation, decision notices and a revision-checked picker. Keep unresolved or historic values readable without guessing, and open scoped files in the owning project.
<!-- SECTION:FINAL_SUMMARY:END -->
