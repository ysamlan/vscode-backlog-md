---
id: TASK-167.4
title: Use configured priorities and the final configured status everywhere
status: To Do
assignee: []
created_date: '2026-12-13T03:33:00Z'
labels: []
dependencies:
  - TASK-167.2
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.57.4
documentation:
  - AGENTS.md
parent_task_id: TASK-167
priority: medium
type: enhancement
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Split out of TASK-167.2 to keep each PR reviewable.

Upstream v1.57.4 (compare against the `v1.57.4` tag):
- **Custom priorities:** priority can be any value from config `priorities`, stored lowercased (v1.48 0efd50f2, BACK-530). The extension maps priorities by substring ("highest" becomes high, "critical" is dropped) and hardcodes high/medium/low in task detail.
- **Final status** is the last configured status everywhere (v1.56 3f9571d7, b461c98d). The extension's parser turns any status containing "done" or "complete" into Done before consulting config, and one Kanban column check still uses `/done|complete/i`.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Priorities come from config priorities when set (any value, stored lowercased) and default to high/medium/low otherwise; priority controls and sorting use the configured list
- [ ] #2 Status parsing never rewrites a configured status (e.g. 'Completed', 'Not Done'); 'done' logic everywhere uses the last configured status
- [ ] #3 AGENTS.md 'Upstream Backlog.md Reference' describes priorities and final-status rules as of v1.57.4
- [ ] #4 Unit tests cover each behavior; bun run test, lint, typecheck, and test:playwright pass
<!-- AC:END -->
