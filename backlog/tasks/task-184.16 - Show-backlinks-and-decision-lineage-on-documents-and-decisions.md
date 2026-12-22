---
id: TASK-184.16
title: Show backlinks and decision lineage on documents and decisions
status: To Do
assignee: []
created_date: '2026-12-22T14:08:19Z'
labels: []
dependencies:
  - TASK-184.15
references:
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-backlinks.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-links.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-lifecycle.ts
parent_task_id: TASK-184
priority: medium
type: feature
workflow_history:
  - at: '2026-12-22T14:08:19Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A reader needs to find affected tasks and the decision that replaced an old one. Backlog 2 distinguishes explicit links, promoted Q&A origins and prose mentions. Build on project-aware link resolution.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Show deduplicated referring tasks, documents and decisions with the correct relation. Navigate source questions, predecessors, successors and the current decision safely.
- [ ] #2 Match upstream mention rules. Ignore code, existing Markdown links and bare URLs. Respect originating project and revision for scoped links and historic records.
- [ ] #3 Cycles, ambiguous IDs and unavailable targets never give a guessed destination or infinite traversal. External edits and project changes refresh the results.
- [ ] #4 Unit tests cover indexing and lineage. Playwright and CDP verify navigation and refresh in mixed workspaces.
<!-- AC:END -->
