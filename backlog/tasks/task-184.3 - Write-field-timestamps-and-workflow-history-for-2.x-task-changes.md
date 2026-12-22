---
id: TASK-184.3
title: Write field timestamps and workflow history for 2.x task changes
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:07:19Z'
updated_date: '2026-12-22T15:14:23Z'
field_updated_at:
  status: '2026-12-22T15:14:23.052Z'
  assignee: '2026-12-22T15:05:05.418Z'
  content: '2026-12-22T15:14:23.052Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-fields.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/workflow-history.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/serializer.ts
modified_files:
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/projectFormat.ts
  - src/core/types.ts
  - src/test/unit/projectFormat.test.ts
  - src/core/taskHistory.ts
  - src/test/unit/fixtures/task-history-2.0.5.md.txt
  - src/test/unit/taskHistory.test.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:19Z'
    status: To Do
  - at: '2026-12-22T15:05:05Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T15:14:23Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogWriter currently updates updated_date alone. A missing field clock can make an edit lose to another branch. Missing workflow events make the upstream history and statistics incorrect. Keep persisted changes separate from the later history UI.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Preserve unknown metadata and round-trip decisions, field_updated_at and workflow_history, including inline checked and unchecked maps. Match the upstream field order and keep 1.x output unchanged.
- [x] #2 Advance only changed status, assignee, labels or content timestamps at millisecond precision. Test no-op saves, ordinal-only edits, rapid edits, manual changes and local versus displayed values.
- [x] #3 Record board entry, promotion, demotion, status transitions and actual AC or DoD flips as upstream does. A combined edit produces one event. Test duplicate text, renumbering and rewording.
- [x] #4 Compare outputs from all writer entry points with tagged fixtures. Never write other branches' merged history or view-only fields into the local file.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Compare the two release tags and a CLI fixture. Test local and visible values, manual edits, no-ops, rapid edits and duplicate checklist items before implementing shared field and workflow logic. Route compatible 2.x task edits through it, retaining guards on unsafe moves and assignment or completion changes until their own tasks. Verify with the CLI, independent review and full CI.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Independent review caught missing list order, Git access for filesystem-only projects and draft edits emitting board history. Fixed and cleared on re-review. All local CI, explicit unit, lint, type and doctor checks passed. Verified a real Kanban drag and a subsequent 2.0.5 CLI edit on temporary copies. Board entry and move events are tested in the shared helper. Enabling those operations requires TASK-184.9 and TASK-184.5. Confirmation and merged views follow in TASK-184.6 and TASK-184.10.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Enable 2.x task edits and checklist toggles with per-field clocks and combined workflow events. Preserve local history, custom YAML and decision links. Keep drafts separate, use file times for manual changes, and retain the 1.x writer.
<!-- SECTION:FINAL_SUMMARY:END -->
