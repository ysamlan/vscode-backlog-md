---
id: TASK-184.3
title: Write field timestamps and workflow history for 2.x task changes
status: To Do
assignee: []
created_date: '2026-12-22T14:07:19Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-fields.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/workflow-history.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/serializer.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:19Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
BacklogWriter currently updates updated_date alone. A missing field clock can make an edit lose to another branch. Missing workflow events make the upstream history and statistics incorrect. Keep persisted changes separate from the later history UI.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Preserve unknown metadata and round-trip decisions, field_updated_at and workflow_history, including inline checked and unchecked maps. Match the upstream field order and keep 1.x output unchanged.
- [ ] #2 Advance only changed status, assignee, labels or content timestamps at millisecond precision. Test no-op saves, ordinal-only edits, rapid edits, manual changes and local versus displayed values.
- [ ] #3 Record board entry, promotion, demotion, status transitions and actual AC or DoD flips as upstream does. A combined edit produces one event. Test duplicate text, renumbering and rewording.
- [ ] #4 Compare outputs from all writer entry points with tagged fixtures. Never write other branches' merged history or view-only fields into the local file.
<!-- AC:END -->
