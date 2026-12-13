---
id: TASK-167.15
title: Recheck agent integration setup against upstream's CLI-first init
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.47.0
parent_task_id: TASK-167
priority: medium
type: chore
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream v1.47 (5a6d8617) made the agent workflow CLI-first: `backlog init` now recommends CLI instructions (agent instruction files plus `backlog instructions ...`), and MCP is optional. The extension's "Set Up Agent Integration" command (`backlog.setupAgentIntegration` in extension.ts), its detection (`AgentIntegrationDetector`) and the integration banner were written for the earlier MCP-first flow.

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/core/init.ts`, `src/agent-instructions.ts`, `src/commands/instructions.ts` and `backlog init --help` output, to learn the current default choice, what files it writes, and how a project counts as integrated.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The setup command and banner text recommend what upstream v1.57.4's init recommends (CLI instructions by default, MCP optional)
- [ ] #2 Integration detection recognizes projects set up by current upstream init (CLI instructions only, MCP only, or both) so the banner does not nag set-up projects
- [ ] #3 Any command-line invocation the extension runs is valid for current upstream
- [ ] #4 Unit tests cover detection of each setup style; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
