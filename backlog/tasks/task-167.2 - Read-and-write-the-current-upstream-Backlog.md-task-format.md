---
id: TASK-167.2
title: Read and write the current upstream Backlog.md task format
status: To Do
assignee: []
created_date: '2026-12-13T00:48:00Z'
labels: []
dependencies:
  - TASK-167.1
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
Upstream Backlog.md changed its task file format and several data rules between v1.44.0 and v1.57.4. The extension's parser and writer still follow the older format. As a result it misreads some upstream-written files, ignores new fields, and churns git diffs by rewriting values in the old style. None of these destroy data on their own; those cases are covered by the sibling data-integrity subtask.

What changed upstream (compare against the `v1.57.4` tag; serializer in `src/markdown/serializer.ts`, sections in `structured-sections.ts`):
- **New task frontmatter fields:** `due_date` (date-only `YYYY-MM-DD`, also allowed on milestones; upstream throws on invalid values; v1.51 89aae73b, 53bbf721), `modified_files` (v1.45 b2b259cc), `type` (v1.48 25e34ff3; config `types` defaults to bug/feature/enhancement/task/chore/docs/spike), and `project` (v1.51 7f9eabcd; config `projects`).
- **Serialization order is now:** id, title, status, assignee, reporter, created_date, updated_date, due_date, labels, milestone, dependencies, references, documentation, modified_files, parent_task_id, subtasks, priority, type, project, ordinal, onStatusChange. The extension currently puts `type` right after `title` and appends the other new fields at the end.
- **Timestamps** are now written as quoted explicit UTC with seconds, e.g. `'2026-11-20T23:18:43Z'` (v1.55 6615b0cd; v1.56 5e678e5f). Legacy `YYYY-MM-DD HH:mm` values are treated as UTC and rewritten on the next edit. The extension can't parse the new form for display: it shows the raw string. The Kanban column also reads legacy strings as local time, so mixed formats sort wrongly.
- **Custom priorities:** priority can be any value from config `priorities`, stored lowercased (v1.48 0efd50f2, BACK-530). The extension maps priorities by substring ("highest" becomes high, "critical" is dropped) and hardcodes high/medium/low in task detail.
- **Final status** is the last configured status everywhere (v1.56 3f9571d7, b461c98d). The extension's parser turns any status containing "done" or "complete" into Done before consulting config, and one Kanban column check still uses `/done|complete/i`.
- **Comments section:** `## Comments` with `<!-- COMMENTS:BEGIN/END -->`, then per comment `<!-- COMMENT:BEGIN/END -->` with `author:`/`created:` lines and the body between `---` delimiters. It sits between Implementation Notes and Final Summary (v1.46 51e74170). The extension ignores it safely, but adds a missing Notes section after Comments instead of before.
- **Decisions:** section bodies are wrapped in `<!-- SECTION:CONTEXT|DECISION|CONSEQUENCES|ALTERNATIVES:BEGIN/END -->`, and decisions gain `updated_date` and `superseded_by` (v1.56 e1c9be1f, 6bad2e63). The extension keeps the marker lines inside the section text.
- **updated_date** is no longer bumped by ordinal-only reorders (v1.48 a0193e50). The extension bumps it on every drag reorder.

This may be large enough to split into more than one PR. If it is, create sibling subtasks under the parent rather than growing this one.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Parser reads due_date, modified_files, type, and project from task frontmatter, and writer round-trips them in upstream v1.57.4's field order (byte-for-byte serializer tests against upstream-written fixtures)
- [ ] #2 New and edited tasks get created_date/updated_date in upstream's quoted UTC 'YYYY-MM-DDTHH:mm:ssZ' form; legacy values still parse as UTC, display as localized dates, and sort correctly mixed with new-form values
- [ ] #3 Priorities come from config priorities when set (any value, stored lowercased) and default to high/medium/low otherwise; priority controls and sorting use the configured list
- [ ] #4 Status parsing never rewrites a configured status (e.g. 'Completed', 'Not Done'); 'done' logic everywhere uses the last configured status
- [ ] #5 Task Comments sections written by upstream are parsed and preserved on save, and Implementation Notes is inserted before Comments when added
- [ ] #6 Decision sections with upstream markers parse to clean section text, and updated_date/superseded_by are read
- [ ] #7 Drag-to-reorder that only changes ordinal does not change updated_date
- [ ] #8 AGENTS.md 'Upstream Backlog.md Reference' (frontmatter fields, serialization order, date formats, body sections, config keys) is updated to v1.57.4
- [ ] #9 Unit tests cover each behavior; bun run test, lint, typecheck, and test:playwright pass
<!-- AC:END -->
