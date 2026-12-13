---
id: TASK-167.3
title: Choose which upstream Backlog.md UI features to adopt
status: To Do
assignee: []
created_date: '2026-12-13T00:49:00Z'
updated_date: '2026-12-13T03:33:00Z'
labels: []
dependencies:
  - TASK-167.2
  - TASK-167.4
  - TASK-167.5
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.57.4
parent_task_id: TASK-167
priority: medium
type: spike
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Upstream's web UI and TUI gained many features between v1.44.0 and v1.57.4. The extension aims to match upstream behavior by default (AGENTS.md "Behavior alignment policy"), but not every feature fits a VS Code sidebar or editor tab, and each one is real work. This task turns the candidate list into a decided set of feature subtasks. Some features need fields or rules from the format subtask (due dates, comments, type, custom priorities), hence the dependency.

Candidates from the Dec 2026 review (upstream version and commit; S/M/L effort estimate):

**Likely worth adopting**
- Kanban board filters for assignee, labels, priority, and milestone. v1.45.0 (83ff6210, 2fb732cc, 38ae38c5). Today only the list view has filters. S–M
- Per-column sort menu: priority (v1.45 027f92c2), created date (v1.48 6226251e), due date (v1.51 89aae73b). Each sort rewrites ordinals. S
- Acceptance-criteria progress ring on cards (v1.51 bd5108d7; v1.52 97c45b75; v1.54 bd0febe7). S
- Task comments: read-only list in preview, add-comment form in edit (v1.46 51e74170). M
- Due dates on cards, task detail, and milestones (v1.51 89aae73b). M
- Task IDs in rendered markdown become links (v1.50 5cc69b61, `src/web/utils/task-id-links.ts`). S
- Field-style search tokens such as `status:`, `priority:`, `label:`, `assignee:`, `type:`, `file:` (v1.45 d0968f01, `src/web/utils/search-command-query.ts`). S
- Docs grouped by folder (v1.48 54bc46ff). S
- Shortcuts to archive and to copy the task ID (TUI v1.45 ebcf5f47). S
- Re-check "Set Up Agent Integration" against upstream's new init default: CLI instructions are recommended, MCP is optional (v1.47 5a6d8617). S

**Maybe (tradeoffs)**
- Task type badge and editing (v1.48 cd25a261). M
- `project` badge, shown only when config `projects` is set (v1.51 7f9eabcd). S–M
- Multi-select cards and drag them together (v1.51 8ad6cc6e). Complicates drag-and-drop and its tests. M–L
- Transitive dependency graph and a "ready" filter (v1.50 646d9bbf; v1.51 6ca02c2f). S–M
- Cleanup dialog that archives finished tasks (v1.57 74be6128). S–M
- Rename and remove milestones (v1.45 3901c4b4). M
- Archive and edit docs/decisions (v1.54 71f7d3e0; v1.56 6bad2e63). M
- Multi-status and exclude-status filters (v1.48 0b3a23d1; v1.51 8a669d9e). S
- Duplicate-ID warning with a doctor command (v1.48 82938ac1). S
- Last-modified date on cards, plus local times with UTC on hover (v1.51 bbcc5bc0; v1.54 7d363a6b). S
- Modified-files list in task detail that opens the files (v1.51 d0d41ccf). S
- Hide empty columns, config `hide_empty_columns` (v1.48 17ca0bfd). S
- Style tiny-markdown-editor 0.2.35's clickable checklist markers as real checkboxes, then unpin it from 0.2.28 (see TASK-165). S

**Probably skip:** static site export, the phone layout, URL deep links, TUI-only composer fixes, and label suggestions (we already autocomplete labels).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The user has reviewed the candidate list and decided adopt, defer, or skip for each item
- [ ] #2 Each adopted feature has its own subtask under TASK-167 with context and testable acceptance criteria, sized to one PR
- [ ] #3 Deferred and skipped items are recorded in this task's notes with the reason
<!-- AC:END -->
