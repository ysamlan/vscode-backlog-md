---
id: TASK-167.5
title: Parse and preserve upstream task Comments and decision section markers
status: Done
assignee: []
created_date: '2026-12-13T03:33:00Z'
updated_date: '2026-12-13T14:56:00Z'
labels: []
dependencies:
  - TASK-167.2
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.57.4
documentation:
  - AGENTS.md
modified_files:
  - src/core/taskComments.ts
  - src/core/BacklogParser.ts
  - src/core/BacklogWriter.ts
  - src/core/types.ts
  - src/test/unit/upstreamCommentsDecisions.test.ts
  - src/test/unit/upstreamTaskFormat.test.ts
  - AGENTS.MD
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
- [x] #1 Task Comments sections written by upstream are parsed and preserved on save, and Implementation Notes is inserted before Comments when added
- [x] #2 Decision sections with upstream markers parse to clean section text, and updated_date/superseded_by are read
- [x] #3 AGENTS.md 'Upstream Backlog.md Reference' body sections and decision frontmatter are updated to v1.57.4
- [x] #4 Unit tests cover each behavior; bun run test, lint, typecheck, and test:playwright pass
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Comments: `src/core/taskComments.ts` ports upstream's parseComments: the v1.57 delimited format (`author:`/`created:` then the body between `---` lines) and the v1.46 per-comment `<!-- COMMENT:BEGIN/END -->` format. The parser reads the COMMENTS block as a protected region, so a `## Heading` inside a comment no longer switches the task section (previously a comment with `## Summary` would have leaked into finalSummary). `Task.comments` is set only when a task has comments. No UI yet: showing and adding comments is a TASK-167.3 candidate.

Section placement: the writer used to append any missing Plan/Notes/Final Summary at the end of the body. It now places them by upstream's updateStructuredSections anchors. Headings inside marked blocks are skipped when finding section bounds. The test fixtures are real v1.57.4 serializeTask output, and the extension's body matches upstream's byte for byte after adding Notes (before Comments) and a Final Summary (after Comments).

Decisions: marked bodies are read as only the text between markers, and a `## ` line inside one is text; `updated_date` and `superseded_by` are read. The decision writer is not called from the UI (only tests), but it now writes upstream's format. createDecision writes markers. updateDecision replaces a body between its markers, or wraps an unmarked section in markers, and stamps `updated_date` only when the title, status or a body changes, as upstream's updateDecisionFromInput does.

Not ported: upstream's comment `index:` metadata (legacy only) and its refusal of marker lines inside comment or decision text. The extension does not write comments, and its decision writer has no UI.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Task `## Comments` sections in upstream's v1.57 and v1.46 formats are parsed into `Task.comments` and kept byte-for-byte on save. A heading inside a comment no longer leaks into task sections. A missing Plan, Notes or Final Summary is now added where upstream puts it (Notes before Comments, Final Summary after), matching upstream output exactly. Decision bodies inside upstream's section markers parse to clean text, and `updated_date`/`superseded_by` are read. The decision writer now keeps and writes the markers and stamps `updated_date` on real edits. AGENTS.md documents the Comments format, section order and decision frontmatter. Verified with 1070 unit tests, 291 Playwright tests, lint and typecheck.
<!-- SECTION:FINAL_SUMMARY:END -->
