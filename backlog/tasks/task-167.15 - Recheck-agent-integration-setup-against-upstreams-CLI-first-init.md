---
id: TASK-167.15
title: Recheck agent integration setup against upstream's CLI-first init
status: Done
assignee:
  - '@codex'
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-22T14:48:19Z'
field_updated_at:
  status: '2026-12-22T14:48:19.991Z'
  assignee: '2026-12-22T14:39:41.552Z'
  content: '2026-12-22T14:48:19.991Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.47.0
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/agent-instructions.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/MIGRATING-TO-2.0.md
modified_files:
  - README.md
  - e2e/tasks.spec.ts
  - src/core/AgentIntegrationDetector.ts
  - src/core/BacklogCli.ts
  - src/core/projectFormat.ts
  - src/core/types.ts
  - src/extension.ts
  - src/providers/TasksController.ts
  - src/test/mocks/vscode.ts
  - src/test/unit/AgentIntegrationDetector.test.ts
  - src/test/unit/BacklogCli.test.ts
  - src/webview/components/shared/AgentSetupBanner.svelte
  - src/webview/components/tasks/Tasks.svelte
  - src/webview/styles.css
  - src/core/agentSetup.ts
  - src/test/unit/agentSetup.test.ts
parent_task_id: TASK-167
priority: high
type: chore
workflow_history:
  - at: '2026-12-22T14:39:41Z'
    from: To Do
    status: In Progress
  - at: '2026-12-22T14:48:19Z'
    from: In Progress
    status: Done
    checked: {ac: [1, 2, 3, 4]}
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The extension's setup command currently sends bare backlog init or a global install to a terminal. A 2.x CLI may upgrade a 1.x backlog even during setup. Backlog 2 removed the MCP server. AgentIntegrationDetector already recognizes both guideline markers but treats an obsolete MCP entry as sufficient setup.

Check v1.57.4 and v2.0.5. Use the selected project and respect workspace trust. Coordinate native initialization with TASK-184.12.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Recognize 1.x MCP-only, CLI-only and mixed setups. In 2.x detect the CLI guidance in AGENTS.md or CLAUDE.md. Treat stale MCP-only configuration as migration guidance, never offer backlog mcp start.
- [x] #2 Offer the project-pinned CLI when available in a trusted project. Identify the version and working directory before invoking setup. No silent global installation or data upgrade, including on activation.
- [x] #3 Explain the effects of 2.x init before running it against 1.x data. Preserve user-written guidance and unrelated servers. The extension remains usable with no CLI.
- [x] #4 Unit tests cover both releases, missing and conflicting versions, mixed roots and trust. Verify the banner and cancellation with Playwright and run the repository checks.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Test current and retired guidance and trust gates. Prefer the selected root’s pinned CLI and show its version, directory and effects before init. Remove automatic installs. Verify banner behavior and cancellation, get independent review and run the full suite.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Independent review identified Windows npm shims and ambiguous root config or session choices. Fixed the launch and upgrade checks and got a clean re-review. Used disposable 2.0.5 setup to verify preserved prose and unrelated MCP settings. Both banner states and tests are captured in tmp/proof-167.15/demo.md.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Agent setup now distinguishes active CLI guidance from retired MCP setup, prefers the project install and presents the CLI version, target and upgrade effects before init. No automatic install. Local CI passed and final unit, lint, type and doctor checks passed.
<!-- SECTION:FINAL_SUMMARY:END -->
