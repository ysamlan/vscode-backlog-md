---
id: TASK-192
title: Review retiring Backlog.md 1.x support in favor of upgrade guidance
status: To Do
assignee: []
created_date: '2026-12-22T16:47:45Z'
due_date: '2027-03-22'
labels: []
dependencies:
  - TASK-184
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/MIGRATING-TO-2.0.md
documentation:
  - docs/backlog-2-compatibility.md
priority: medium
type: task
workflow_history:
  - at: '2026-12-22T16:47:45Z'
    status: To Do
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Review this on March 22, 2027, three months after the migration work began. Keep both formats working throughout the initial 2.x rollout. This date is a review checkpoint, with no automatic cutoff. Once the transition is announced and approved, replace 1.x reading and editing with an upgrade notice per project. Avoid maintaining two sets of parsing and write rules indefinitely.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Check the 2.x rollout and remaining 1.x issues. Record a supported release boundary and give advance notice in the README and release notes, or record why support continues and set another review date.
- [ ] #2 After retirement, identify confirmed 1.x projects using only format detection. Skip task and record loading, indexing, editor features and mutations for those projects. Keep 2.x projects fully usable in mixed workspaces.
- [ ] #3 Offer a clear upgrade guide for the selected project. Explain backup or commit, the compatible CLI version, that the first list command upgrades files, verification with doctor, agent setup and how to reload the project. Never run the CLI or change files on open.
- [ ] #4 Treat unmarked early 2.x, ambiguous, malformed and future formats separately. Never tell users to upgrade an uncertain project as though it were confirmed 1.x.
- [ ] #5 Cover detection, cancellation, zero writes, no CLI execution, project switching and re-detection after an external upgrade. Retain the minimum 1.x fixtures needed for these tests and remove obsolete fallback code once the cutoff is approved.
<!-- AC:END -->
