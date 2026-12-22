---
id: TASK-184
title: Support Backlog.md 2.x alongside 1.x in the VS Code extension
status: To Do
assignee: []
created_date: '2026-12-22T14:05:54Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/MIGRATING-TO-2.0.md
  - TASK-167
  - TASK-183
documentation:
  - docs/backlog-2-compatibility.md
priority: high
type: task
workflow_history:
  - at: '2026-12-22T14:05:54Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The extension currently targets v1.57.4 (TASK-167). Our repository moved to the 2.0.5 CLI in TASK-183. Upstream reuses several 1.x names and folders with different meanings. A wrong interpretation can send an edit to another project, drop a question or lose links to a promoted draft.

Keep native file access and choose behavior per backlog. Opening a folder must never trigger an upgrade. Compare the v1.57.4 and v2.0.5 tags in the local upstream checkout. Each subtask is one PR. Reuse existing work for agent setup, comments, Markdown links, cleanup, graph filters and duplicate warnings. See the linked compatibility review for ordering and deferred work.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The linked compatibility tasks are verified or explicitly deferred with a reason. Fixtures from both releases remain covered in CI.
- [ ] #2 Opening and switching between 1.x and 2.x backlogs does not write files or require an installed CLI. Edits use the selected project's format and workflow rules.
- [ ] #3 The first feature batch covers child project switching, Q&A and feedback, decision links and backlinks, and multi-level subtasks.
- [ ] #4 README, agent guidance and release notes describe the tested versions, limitations and opt-in upgrade path.
<!-- AC:END -->
