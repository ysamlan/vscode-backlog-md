---
id: TASK-184.12
title: Initialize new 2.x backlogs with upstream config and no-Git defaults
status: Done
assignee:
  - '@codex'
created_date: '2026-12-22T14:08:17Z'
updated_date: '2026-12-22T17:26:17Z'
field_updated_at:
  status: '2026-12-22T17:26:17.685Z'
  assignee: '2026-12-22T17:18:52.405Z'
  content: '2026-12-22T17:26:17.685Z'
labels: []
dependencies:
  - TASK-184.1
references:
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/init.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/config-schema.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/prefix-config.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/constants/index.ts
modified_files:
  - src/core/agentSetup.ts
  - src/core/initBacklog.ts
  - src/extension.ts
  - src/test/unit/agentSetup.test.ts
  - src/test/unit/initBacklog.test.ts
  - src/providers/initWizard.ts
  - src/test/unit/modernInit.test.ts
parent_task_id: TASK-184
priority: medium
type: task
workflow_history:
  - at: '2026-12-22T14:08:18Z'
    status: To Do
  - at: '2026-12-22T17:18:52Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T17:26:17Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The extension creates its own config in initBacklog.ts. The existing wizard assumes 1.x fields, a 30-day branch window and a letters-only prefix. Upstream added data versioning, reserved prefixes and support for running without Git.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Offer a deliberate 2.x initialization path with the upstream data marker, selected directory, project name, statuses and prefix. Reject reserved prefixes. Keep the 1.x option.
- [x] #2 Use the tagged 2.x defaults, including a zero branch-age window for new projects. In filesystem-only mode disable Git-dependent settings and operations.
- [x] #3 An existing project is never silently upgraded or restamped. Do not install agent instructions without permission. Coordinate setup with TASK-167.15.
- [x] #4 Compare generated config with disposable CLI-initialized repos. Test custom roots, no Git, invalid settings, cancellation and 1.x behavior.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Compare default and filesystem-only output with isolated projects from the pinned 2.0.5 CLI. Offer an explicit format and Git choice, validate prefixes and storage paths, and keep 1.x initialization. Cover cancellation, existing roots, settings, and no-Git operations, verify in VS Code, run independent review and all local CI checks.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Independent review findings covered missing Git repositories, Draft status validation, fixture environment isolation, no-Git agent setup and custom path validation. Verified with 2.0.5 CLI initialization and task reads in disposable directories, a VS Code Showboat walkthrough, 1538 unit tests, lint, types, doctor and local CI including 322 Playwright, 17 CDP and 4 VS Code tests.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Choose Backlog.md 2.x with Git, 2.x without Git, or 1.x in quick and custom setup. Create fresh default, hidden or custom locations with 2.0.5 settings. Preserve existing collections, require explicit agent setup, and keep filesystem-only setup free of Git prompts.
<!-- SECTION:FINAL_SUMMARY:END -->
