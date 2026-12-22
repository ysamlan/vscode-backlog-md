---
id: TASK-167.15
title: Recheck agent integration setup against upstream's CLI-first init
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-22T14:09:56Z'
field_updated_at:
  content: '2026-12-22T14:09:56.894Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.47.0
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/agent-instructions.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/MIGRATING-TO-2.0.md
parent_task_id: TASK-167
priority: high
type: chore
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The extension's setup command currently sends bare backlog init or a global install to a terminal. A 2.x CLI may upgrade a 1.x backlog even during setup. Backlog 2 removed the MCP server. AgentIntegrationDetector already recognizes both guideline markers but treats an obsolete MCP entry as sufficient setup.

Check v1.57.4 and v2.0.5. Use the selected project and respect workspace trust. Coordinate native initialization with TASK-184.12.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Recognize 1.x MCP-only, CLI-only and mixed setups. In 2.x detect the CLI guidance in AGENTS.md or CLAUDE.md. Treat stale MCP-only configuration as migration guidance, never offer backlog mcp start.
- [ ] #2 Offer the project-pinned CLI when available in a trusted project. Identify the version and working directory before invoking setup. No silent global installation or data upgrade, including on activation.
- [ ] #3 Explain the effects of 2.x init before running it against 1.x data. Preserve user-written guidance and unrelated servers. The extension remains usable with no CLI.
- [ ] #4 Unit tests cover both releases, missing and conflicting versions, mixed roots and trust. Verify the banner and cancellation with Playwright and run the repository checks.
<!-- AC:END -->
