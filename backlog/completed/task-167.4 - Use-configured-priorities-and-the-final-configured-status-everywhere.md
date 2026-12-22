---
id: TASK-167.4
title: Use configured priorities and the final configured status everywhere
status: Done
assignee: []
created_date: '2026-12-13T03:33:00Z'
updated_date: '2026-12-13T14:51:00Z'
labels: []
dependencies:
  - TASK-167.2
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.57.4
documentation:
  - AGENTS.md
modified_files:
  - src/core/priorityConfig.ts
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/ordinalUtils.ts
  - src/core/types.ts
  - src/core/dependencyReadiness.ts
  - src/providers/TasksController.ts
  - src/providers/TaskDetailProvider.ts
  - src/providers/TaskPreviewViewProvider.ts
  - src/language/BacklogCompletionProvider.ts
  - src/webview/components/kanban/KanbanColumn.svelte
  - src/webview/components/kanban/KanbanBoard.svelte
  - src/webview/components/kanban/MilestoneSection.svelte
  - src/webview/components/list/ListView.svelte
  - src/webview/components/dashboard/PriorityBreakdown.svelte
  - src/webview/components/shared/PriorityIcon.svelte
  - src/webview/components/task-detail/TaskHeader.svelte
  - src/webview/components/tasks/CompactTaskDetails.svelte
  - src/webview/components/tasks/Tasks.svelte
  - AGENTS.MD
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
- [x] #1 Priorities come from config priorities when set (any value, stored lowercased) and default to high/medium/low otherwise; priority controls and sorting use the configured list
- [x] #2 Status parsing never rewrites a configured status (e.g. 'Completed', 'Not Done'); 'done' logic everywhere uses the last configured status
- [x] #3 AGENTS.md 'Upstream Backlog.md Reference' describes priorities and final-status rules as of v1.57.4
- [x] #4 Unit tests cover each behavior; bun run test, lint, typecheck, and test:playwright pass
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Ported upstream v1.57.4 `src/utils/priority-config.ts` as `src/core/priorityConfig.ts` (options, normalize, resolve, rank, label), plus two extension helpers: `resolvePriorityUpdate` (webview '' clears, unconfigured ignored) and `priorityMenuOptions` (keeps a task's unconfigured priority visible in menus).

Decisions:
- Parser keeps any stored priority lowercased, as upstream's parser does; only writes from webview controls are validated against config. Upstream CLI/MCP reject unconfigured values at the command layer, which the extension's menus mirror.
- Status parsing dropped the substring heuristics (done/complete/progress/draft/todo). A configured status in other letter case takes the configured spelling (upstream createStatusResolver); anything else stays as written.
- Final status uses the existing `isTerminalStatus` everywhere: Kanban newest-first column, milestone progress in the grouped board, dashboard milestone counts.
- Kept the extension's priority tiebreaker on equal ordinals (upstream sorts ties by created date); it now ranks by configured position. Switching tie order is out of scope.
- Priority icons: high/medium/low keep their chevrons; other priorities get a neutral lucide flag, titled with the title-cased value (upstream web cards also label unconfigured badges with formatPriorityLabel without config).
- Fixed in passing: clearing priority from the sidebar preview sent `undefined`, which JSON drops, so it never cleared; it now sends ''.

Visual proof: tmp/visual-proof-task-167.4.md (gitignored).
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Priorities come from config.yml `priorities` (highest first, default High/Medium/Low) in task detail, preview, list filter/sort, Kanban tiebreak, dashboard and completions; tasks store them lowercased. Status parsing never rewrites a status into another, and the last configured status is the only "done" status across Kanban, milestone progress and the dashboard. AGENTS.md documents both rules. Verified with 1077 unit tests, 296 Playwright tests, 12 CDP tests, lint and typecheck.
<!-- SECTION:FINAL_SUMMARY:END -->
