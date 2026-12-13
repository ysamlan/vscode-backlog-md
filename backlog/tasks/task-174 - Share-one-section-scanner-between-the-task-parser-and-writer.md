---
id: TASK-174
title: Share one section scanner between the task parser and writer
status: To Do
assignee: []
created_date: '2026-12-13T16:33:00Z'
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
Follow-up from TASK-167.5's local Codex reviews. `BacklogParser.parseTaskContent` walks task sections with its own line-by-line state machine (marker flags, `## ` heading matching by substring), while `BacklogWriter` finds sections with `bodySections`/`findSection` plus separate `indexOf` marker lookups for Description, AC and DoD. TASK-167.5 aligned them for comments, code fences and unmatched markers, but each review found another case where the two disagree, and a disagreement means an edit can replace text the parser never showed.

Remaining known gaps:
- A whole-line Description/AC/DoD marker quoted inside a comment still matches the writer's `indexOf` lookup when the task has no real marker
- The parser switches sections on a `## ` line inside a marked Description block; the writer does not
- The parser matches headings by substring (`includes('plan')`), the writer by exact title (`SECTION_TITLES`)

Research upstream first (AGENTS.md behavior alignment policy): at the `v1.57.4` tag, `src/markdown/structured-sections.ts` (its sentinel-block scan, `findSentinelBlocks`) and `src/markdown/parser.ts`, and port one scanner both sides use.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 One module scans a task body into sections (marked blocks, legacy headings, comments, code fences) and both the parser and the writer use it
- [ ] #2 Heading and marker matching follow upstream v1.57.4's rules, with any divergence documented
- [ ] #3 Every case fixed in TASK-167.5 keeps its regression test, plus tests for the three remaining gaps listed in the description
- [ ] #4 Round-trip tests: upstream fixtures parse and re-serialize byte-for-byte after a no-op edit; bun run test, lint and typecheck pass
<!-- AC:END -->
