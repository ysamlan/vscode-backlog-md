---
id: TASK-167.5
title: Parse and preserve upstream task Comments and decision section markers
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

Upstream v1.57.4 (compare against the `v1.57.4` tag; sections in `src/markdown/structured-sections.ts`):
- **Comments section:** `## Comments` with `<!-- COMMENTS:BEGIN/END -->`, then per comment `<!-- COMMENT:BEGIN/END -->` with `author:`/`created:` lines and the body between `---` delimiters. It sits between Implementation Notes and Final Summary (v1.46 51e74170). The extension ignores it safely, but adds a missing Notes section after Comments instead of before.
- **Decisions:** section bodies are wrapped in `<!-- SECTION:CONTEXT|DECISION|CONSEQUENCES|ALTERNATIVES:BEGIN/END -->`, and decisions gain `updated_date` and `superseded_by` (v1.56 e1c9be1f, 6bad2e63). The extension keeps the marker lines inside the section text.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Task Comments sections written by upstream are parsed and preserved on save, and Implementation Notes is inserted before Comments when added
- [ ] #2 Decision sections with upstream markers parse to clean section text, and updated_date/superseded_by are read
- [ ] #3 AGENTS.md 'Upstream Backlog.md Reference' body sections and decision frontmatter are updated to v1.57.4
- [ ] #4 Unit tests cover each behavior; bun run test, lint, typecheck, and test:playwright pass
<!-- AC:END -->
