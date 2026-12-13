---
id: TASK-169
title: Show the transitive dependency graph and add a "ready" filter
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-13T16:40:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.51.0
  - TASK-167.3
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up deferred in TASK-167.3. Upstream v1.50 (646d9bbf) added dependency readiness guidance in the TUI and browser, and v1.51 (6ca02c2f) shows bidirectional, transitive dependency graphs in task details (as the Backlog MCP `task_view` output does: "Depends on (1 direct, 3 total)" and "Dependents"). The extension shows direct dependencies, blocks and a blocked badge, computed in `src/core/dependencyReadiness.ts`.

Research upstream first (AGENTS.md behavior alignment policy): at the `v1.57.4` tag, `src/utils/readiness.ts`, `src/utils/dependency-graph.ts`, `src/core/task-detail.ts` and `src/formatters/dependency-graph-text.ts` for what counts as ready (final configured status, archived dependencies), cycle handling, and how the graph is presented.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Task detail shows dependencies and dependents transitively, with direct and total counts and statuses, as upstream presents them
- [ ] #2 Cycles and missing dependencies are shown without hanging or crashing, as upstream handles them
- [ ] #3 The list view (and Kanban filters, if TASK-167.6 has shipped) can filter to ready tasks by upstream's getTaskReadiness: the task itself is unfinished and on the board (not in the final status, not archived), and its dependencies are all satisfied
- [ ] #4 Unit tests cover the graph and readiness rules, including cycles, archived dependencies, and finished or archived tasks never counting as ready; Playwright tests cover the UI; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
