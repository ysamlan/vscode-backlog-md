---
id: TASK-174
title: Share one section scanner between the task parser and writer
status: Done
assignee: []
created_date: '2026-12-13T16:33:00Z'
updated_date: '2026-12-13T20:29:00Z'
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
- [x] #1 One module scans a task or decision body into sections (marked blocks, legacy headings, comments, code fences, raw HTML blocks, list containers) and both the parser and the writer use it
- [x] #2 Heading and marker matching follow upstream v1.57.4's rules, including depth-counted nested markers and list-contained headings, with any divergence documented
- [x] #3 Every case fixed in TASK-167.5 keeps its regression test, plus tests for the four remaining gaps listed in the description
- [x] #4 Round-trip tests: upstream fixtures parse and re-serialize byte-for-byte after a no-op edit; bun run test, lint and typecheck pass
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
New module `src/core/sectionScanner.ts`: `scanSections(body)` makes one pass over the lines and returns each `## ` section, with its key, its range, and its marked body when it has one. `findSection` picks the section that reads and edits use: the first marked one, else the first heading, as upstream's extractStructuredSection does. `sectionBodyRange` gives the text range. The code-fence/HTML/list tracker moved here from taskComments.ts and now reports the open list item's content column.

Users:
- `BacklogParser.parseTaskContent` and `parseDecisionContent` replace their line state machines with the scan.
- `BacklogWriter` uses it for sectionText, one shared `replaceSectionText` (behind the description, checklist and structured updates), insertSection anchors, findChecklistSectionRange and decisionSectionRanges. All the `indexOf` marker lookups are gone.

Rules (upstream v1.57.4 `structured-sections.ts`):
- Markers are whole unindented lines, with trailing whitespace allowed.
- Same-family BEGIN/END pairs are depth-counted (`findSentinelBlocks`), and a BEGIN with no END is text.
- A marked body counts only when its BEGIN is in the section's own family and follows the heading and blank lines only.
- Any other paired block is opaque text, so nothing inside it is structure.
- Headings are `## ` indented 0-3 spaces, outside fences, raw HTML and list items.
- Titles must match whole.

Divergences, documented in the module header:
- A marker inside a code fence is text.
- The short `## Plan`/`## Notes`/`## Summary` titles are kept, because BacklogWriter.test covers the legacy `## Notes` variant.

Behavior changes now that both sides agree:
- The parser no longer drops lines starting with `<!--` inside sections. An edit replaced them without the user ever seeing them.
- Several sections of one key are no longer concatenated: the one the writer edits is shown.
- Items after a checklist's END marker are not read, as in upstream.
- The `# Title` fallback reads only the lines before the first section.

Tests: `src/test/unit/sectionScanner.test.ts` has 12 scanner unit tests and 8 parser+writer tests covering:
- the four gaps
- a toggle that skips a checklist quoted in a comment
- a visible HTML comment
- a byte-for-byte no-op save of a tricky body

All 8 failed against main's parser and writer. The regression tests from TASK-167.5 are unchanged and pass.

Round trips (AC #4): new no-op tests save every section with the text the parser read, for upstream's full task fixture (upstreamTaskFormat.test), its comments task and its decision (upstreamCommentsDecisions.test). Each file stays byte-for-byte the same. Checks: unit 1153 passed, lint and typecheck clean, CDP 12/12 passed. No webview changes, so Playwright and a visual proof don't apply.

/simplify:
- `sectionScanner` now exports `sectionText` and `preambleHeading`, and the parser, writer and tests use them in place of 4 copied slicers and 2 copied title lookups.
- `findSection` applies each key's rule (decision keys: first heading, as upstream's getDecisionSections), so the decision parser no longer goes around it.
- `findChecklistSectionRange` returns `sectionBodyRange`. The checklist toggle now scans only the body after the frontmatter, as the parser does, with a new test: a `## Acceptance Criteria` line inside a YAML block no longer captures the toggle.
- Decision markers come from `sectionMarkers`.
- Removed the unused `marked.endEnd`, the `BLOCK_MARKER_PATTERN` export, the `COMMENTS_*_MARKER` exports and a stray JSDoc line.

Skipped as minor at real sizes (< 1 ms per save):
- the per-line allocations in `htmlBlockStart` (moved code)
- repeated scans of one body within updateTask

Filed as follow-ups (outside this task): TASK-175 (milestone description edits delete the rest of the file) and TASK-176 (the toggle regex misses items the parser shows).

Local Codex review pass 1 (6 findings, all fixed, each with a test that failed before the fix):
- P1: a `# Title` fallback after a section was added above it was lost. The title now comes from the first `# ` heading outside fences, raw HTML, lists and blocks (`scanBody().titleHeading`). That also fixes P3: a `# ` line in a fenced example became a decision's title.
- P1: prose before an unattached `<!-- AC:BEGIN -->` was deleted on edit. A checklist section now takes its own block anywhere in the section as its marked body, because its items-only editor can't show the prose. This is a documented divergence.
- P2: a toggle with no checklist section rewrote matches across the whole file. It now changes nothing.
- P2: checklist items inside another family's block (an example NOTES block in the AC body) were read and toggled. They are now masked, as upstream's parseChecklist does, with `foreignBlockRanges`.
- P2: `- - -` / `* * *` thematic breaks were read as list items, which hid a following indented heading.

Security review (the standard /security-review run via subagent): no findings.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The task parser, the decision parser and the writer now find sections with one shared scan, `src/core/sectionScanner.ts`, ported from upstream v1.57.4's rules. Before, each had its own scanner, and an edit could replace text the UI never showed.

Fixes the four gaps left from TASK-167.5:
- markers quoted in a comment
- heading titles matched by substring
- `## ` lines inside list items
- nested same-family markers, now depth-counted

Also fixes: HTML comment lines in a section were hidden yet dropped on save; they are now shown. Repeated sections of one key were concatenated; now the one the writer edits is shown. The two kept divergences are documented in the module header and AGENTS.md: markers inside code fences are text, and the short Plan/Notes/Summary titles still count.
<!-- SECTION:FINAL_SUMMARY:END -->
