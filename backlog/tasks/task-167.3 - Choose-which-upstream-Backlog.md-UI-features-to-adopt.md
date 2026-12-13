---
id: TASK-167.3
title: Choose which upstream Backlog.md UI features to adopt
status: Done
assignee: []
created_date: '2026-12-13T00:49:00Z'
updated_date: '2026-12-13T16:33:00Z'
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
- [x] #1 The user has reviewed the candidate list and decided adopt, defer, or skip for each item
- [x] #2 Each adopted feature has its own subtask under TASK-167 with context and testable acceptance criteria, sized to one PR
- [x] #3 Deferred and skipped items are recorded in this task's notes with the reason
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Decisions (user, 2026-12-13).

Adopt, each a subtask of TASK-167, sized to one PR, and each pointing at upstream's v1.57.4 sources:
- TASK-167.6 Kanban filters (assignee, labels, priority, milestone)
- TASK-167.7 per-column sort menu (priority, creation date either way; upstream has no due-date sort, despite the candidate list)
- TASK-167.8 acceptance-criteria progress ring on cards
- TASK-167.9 show and add task comments
- TASK-167.10 due dates on tasks and milestones, milestone due-date editing included
- TASK-167.11 task IDs in rendered markdown become links
- TASK-167.12 field search tokens (status:, priority:, label:, modifiedFile:, ...; upstream has no file: token, despite the candidate list)
- TASK-167.13 docs grouped by folder
- TASK-167.14 archive and copy-ID shortcuts
- TASK-167.15 recheck agent integration setup against upstream's CLI-first init
- TASK-167.16 modified-files list in task detail (was "maybe")
- TASK-167.17 hide empty columns, config hide_empty_columns, revealing hidden columns while dragging as upstream (was "maybe")
- TASK-167.18 tiny-markdown-editor clickable checklist markers, then unpin (was "maybe")

Deferred, each a standalone low-priority follow-up task. The user wants all of them eventually ("the defers sound good but as follow up tasks"); they wait until the adopted batch ships because each is worth less than its effort right now:
- TASK-168 multi-select cards and move them together: complicates drag-and-drop and its Playwright and CDP tests (M–L).
- TASK-169 transitive dependency graph and "ready" filter: the existing blocked/ready indicators cover the common case; the full graph is extra UI.
- TASK-170 cleanup dialog that archives finished tasks: archive already works one task at a time, and the dialog builds on the configured final status (TASK-167.4).
- TASK-171 rename and remove milestones: milestones change rarely, and the MCP and CLI already rename and remove them.
- TASK-172 archive and edit documents and decisions: documents and decisions are mostly written by agents through the MCP; the comments and decision-marker format work (TASK-167.5) comes first.
- TASK-173 duplicate task ID warning: rare in practice; upstream's own fix is mostly a doctor command outside the UI.

Skipped, not picked from the "maybe" list:
- Task type badge and editing: crowds cards and the preview for little gain. The parser already reads `type`.
- Project badge: only helps repos that configure `projects`, and adds conditional layout.
- Last-modified date on cards: visual noise on every card.
- Multi-status and exclude-status filters: a new multi-select control that overlaps with the adopted `status:` search token (TASK-167.12).

Skipped, already "probably skip":
- Static site export: the extension shows the backlog inside VS Code; there is no web server to export from.
- Phone layout: VS Code has no phone client.
- URL deep links: webviews have no addressable URLs; VS Code commands and the task links (TASK-167.11) open tasks instead.
- TUI-only composer fixes: the extension has no TUI.
- Label suggestions: labels already autocomplete in task detail and frontmatter.

These can be revived as new tasks if the need changes.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The user reviewed every candidate upstream UI feature. 13 were adopted as TASK-167 subtasks (TASK-167.6 to 167.18) and 6 deferred as standalone low-priority follow-ups (TASK-168 to 173). Each task cites the upstream commits and the v1.57.4 source files to research first, per the behavior alignment policy. The skipped items and their reasons are recorded in the notes.
<!-- SECTION:FINAL_SUMMARY:END -->
