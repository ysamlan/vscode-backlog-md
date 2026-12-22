---
id: TASK-191
title: Sequence Backlog.md 2.x support and document the review workflow
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:25:31Z'
updated_date: '2026-12-22T14:28:05Z'
field_updated_at:
  status: '2026-12-22T14:28:05.135Z'
  content: '2026-12-22T14:28:05.135Z'
labels: []
dependencies: []
references:
  - TASK-183
  - TASK-184
documentation:
  - docs/backlog-2-compatibility.md
modified_files:
  - AGENTS.md
  - CONTRIBUTING.md
  - docs/backlog-2-compatibility.md
type: docs
workflow_history:
  - at: '2026-12-22T14:25:31Z'
    status: In Progress
  - at: '2026-12-22T14:28:05Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3]}
---

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Document a dependency-checked PR order for all 17 compatibility subtasks, starting with safe detection. Identify related work and deferred features.
- [x] #2 Fix missing prerequisites for feedback, comments and record editing, and explain how to edit this repository safely until extension support lands.
- [x] #3 Record the independent review and PR workflow for every task and use it for this follow-up.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Check the recommendations from the review of PR #52, update prerequisites and verify the order against the CLI. Document review steps and contributor guidance. Get an independent review of this branch, run checks and open a PR.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Checked all 17 children against the task list and verified the first step unlocks eight tasks. Independent review identified the main-only CI trigger. Added explicit CI verification on retarget and received a clean second review.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Recorded the dependency-checked sequence and per-task reviews. Fixed prerequisites for comments, feedback and record editing. Doctor, unit tests, lint, typecheck and full local CI passed.
<!-- SECTION:FINAL_SUMMARY:END -->
