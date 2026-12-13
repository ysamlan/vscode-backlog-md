---
id: TASK-174
title: Share one section scanner between the task parser and writer
status: To Do
assignee: []
created_date: '2026-12-13T16:33:00Z'
updated_date: '2026-12-13T16:52:00Z'
labels: []
dependencies:
  - TASK-167.5
references:
  - TASK-167.5
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.57.4
priority: low
type: chore
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up from TASK-167.5's local Codex reviews. `BacklogParser.parseTaskContent` and `parseDecisionContent` walk sections with their own line-by-line state machines, while `BacklogWriter` finds sections with `bodySections`/`findSection` plus separate `indexOf` marker lookups for Description, AC and DoD. TASK-167.5 aligned them case by case (comments, code fences with list containers and raw HTML blocks, unmatched markers, CRLF, exact decision titles, headings indented up to three spaces), but each of its five review passes found another case where the two disagree, and a disagreement means an edit can replace text the parser never showed.

Remaining known gaps:
- A whole-line Description/AC/DoD marker quoted inside a comment still matches the writer's `indexOf` lookup when the task has no real marker
- The task parser matches headings by substring (`includes('plan')`), the writer by exact title (`SECTION_TITLES`)
- A `## ` heading that belongs to a list item (`- item` then an indented `  ## Notes`) counts as a section heading in both scanners; upstream's mdast parse treats it as list content
- Nested same-family markers left by older writers (a Context BEGIN/END pair inside a Context body) stop at the first END; upstream's `findSentinelBlocks` depth-counts them

Research upstream first (AGENTS.md behavior alignment policy): at the `v1.57.4` tag, `src/markdown/structured-sections.ts` (`findSentinelBlocks`, `decisionSectionRanges`, the fence and HTML-block tracking in `collapseBlankLines`) and `src/markdown/parser.ts`, and port one scanner both sides use. Upstream finds decision headings with mdast (`fromMarkdown`); consider whether to take that dependency or keep a line scanner with the same rules.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 One module scans a task or decision body into sections (marked blocks, legacy headings, comments, code fences, raw HTML blocks, list containers) and both the parser and the writer use it
- [ ] #2 Heading and marker matching follow upstream v1.57.4's rules, including depth-counted nested markers and list-contained headings, with any divergence documented
- [ ] #3 Every case fixed in TASK-167.5 keeps its regression test, plus tests for the four remaining gaps listed in the description
- [ ] #4 Round-trip tests: upstream fixtures parse and re-serialize byte-for-byte after a no-op edit; bun run test, lint and typecheck pass
<!-- AC:END -->
