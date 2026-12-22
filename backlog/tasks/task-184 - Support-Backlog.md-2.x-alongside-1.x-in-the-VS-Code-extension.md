---
id: TASK-184
title: Support Backlog.md 2.x alongside 1.x in the VS Code extension
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:05:54Z'
updated_date: '2026-12-22T18:38:34Z'
field_updated_at:
  status: '2026-12-22T18:38:34.110Z'
  assignee: '2026-12-22T18:25:16.411Z'
  content: '2026-12-22T18:38:34.110Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/MIGRATING-TO-2.0.md
  - TASK-167
  - TASK-183
documentation:
  - docs/backlog-2-compatibility.md
modified_files:
  - README.md
  - AGENTS.md
  - CHANGELOG.md
  - docs/backlog-2-compatibility.md
  - backlog/tasks/task-171 - Rename-and-remove-milestones.md
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:05:54Z'
    status: To Do
  - at: '2026-12-22T18:25:16Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T18:38:34Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The extension currently targets v1.57.4 (TASK-167). Our repository moved to the 2.0.5 CLI in TASK-183. Upstream reuses several 1.x names and folders with different meanings. A wrong interpretation can send an edit to another project, drop a question or lose links to a promoted draft.

Keep native file access and choose behavior per backlog. Opening a folder must never trigger an upgrade. Compare the v1.57.4 and v2.0.5 tags in the local upstream checkout. Each subtask is one PR. Reuse existing work for agent setup, comments, Markdown links, cleanup, graph filters and duplicate warnings. See the linked compatibility review for ordering and deferred work.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The linked compatibility tasks are verified or explicitly deferred with a reason. Fixtures from both releases remain covered in CI.
- [x] #2 Opening and switching between 1.x and 2.x backlogs does not write files or require an installed CLI. Edits use the selected project's format and workflow rules.
- [x] #3 The first feature batch covers child project switching, Q&A and feedback, decision links and backlinks, and multi-level subtasks.
- [x] #4 README, agent guidance and release notes describe the tested versions, limitations and opt-in upgrade path.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Audit all 17 compatibility tasks, related PRs and follow-ups. Document the two supported formats, safeguards, feature limits and opt-in upgrade in the README, release notes, agent guidance and compatibility guide. Validate links, fixtures and tests, run independent review and full CI.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Audited all 17 child tasks and the related setup and duplicate ID PRs. All criteria checked. Tracked 16 separate follow-ups including 2.x milestone creation under TASK-171 and the March support review under TASK-192. Independent review caught BACKLOG_CWD and missing 2.x limitations. Verified a pinned migration in disposable copies. Re-review clear. Verified 11 local links and images, 13 command names, lint, typecheck, doctor and local CI with 1577 unit tests, 335 Playwright, 20 CDP and 4 extension tests. One native watcher case runs on Linux.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Support native Backlog.md 1.x and 2.x workflows with project-specific safety checks. Added project switching, task questions, Needs feedback, decision links, backlinks and multi-level tasks. Documented compatibility, limits, opt-in upgrades and the review checkpoint for 1.x.
<!-- SECTION:FINAL_SUMMARY:END -->
