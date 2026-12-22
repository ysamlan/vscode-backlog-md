---
id: TASK-184.6
title: Confirm unfinished acceptance criteria and assignment takeovers in 2.x
status: To Do
assignee: []
created_date: '2026-12-22T14:07:20Z'
labels: []
dependencies:
  - TASK-184.3
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-completion.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-fields.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/backlog.ts
parent_task_id: TASK-184
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:07:21Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The 2.0.5 completion guard checks acceptance criteria when entering the final status. A DoD-only open item succeeded in a CLI probe despite broader migration-guide wording. Replacing or clearing a holder requires confirming the current assignment.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Use the resulting checklist on creation, promotion, status menus and board moves. Show open AC numbers before overriding. Leave boxes open after confirmation. DoD alone and edits already in the final status do not trigger this prompt.
- [ ] #2 Replacing or clearing a populated assignment shows the holder and confirms against the reviewed revision, including repeat claims under the same name. Unrelated saves never submit a takeover.
- [ ] #3 Cancellation or a concurrent change causes no write or callback and reverts optimistic UI. A confirmed move produces one history entry and callback.
- [ ] #4 Cover 1.x, custom status ordering, combined edits and two writers in unit tests, with Playwright and CDP for drag, reassignment, cancellation and disk state.
<!-- AC:END -->
