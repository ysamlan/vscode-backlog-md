---
id: TASK-178
title: Find decision section headings with mdast as upstream does
status: Done
assignee: []
created_date: '2026-12-13T22:24:00Z'
updated_date: '2026-12-14T19:02:00Z'
labels:
  - upstream-parity
dependencies:
  - TASK-174
priority: low
type: chore
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Upstream v1.57.4 finds unmarked decision sections (Context, Decision, Consequences, Alternatives) with mdast-util-from-markdown: `decisionSectionRanges` in src/markdown/structured-sections.ts parses for depth-2 headings, resumes parsing after each marked block's END, and matches whole titles. TASK-174's scanner approximates this with its CommonMark line tracker, which disagrees with mdast on rare inputs (blockquotes, tabs in list items, HTML blocks or indented code inside list items).

Port `decisionSectionRanges` with mdast-util-from-markdown (the dependency TASK-177 adds; upstream pins 2.1.0) so decision reads and writes use upstream's exact boundaries, including its masking of `<pre/>`-style self-closing raw-text tags where it does that. Keep the existing refusal of duplicate sections and marker lines in unmarked bodies.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Unmarked decision section boundaries come from mdast-util-from-markdown depth-2 headings, as upstream's decisionSectionRanges
- [x] #2 Parsing resumes after each marked block's END, so a marked body owns its Markdown
- [x] #3 Upstream decision fixtures still save back byte-for-byte
- [x] #4 Existing duplicate-section and marker-line refusals still hold
- [x] #5 The CommonMark line tracker is removed: a task's or decision's fallback title (no frontmatter title) is the first top-level `# ` heading mdast finds outside marked blocks, computed only when the title is missing
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Ported upstream v1.57.4's `decisionSectionRanges` into `sectionScanner.ts` as `scanDecision`:
- `decisionBlocks` is `findSentinelBlocks`: an exact `## Title` line, blank lines, its BEGIN, END at same-key depth zero.
- Every top-level depth-2 heading that mdast finds (ATX or setext) bounds a section. Only a heading whose source is exactly `## <title>` (trailing whitespace allowed, any case) names one. Parsing resumes after a marked body's END.

What changed for readers and writers, all matching upstream:
- A setext heading, `##\tTitle`, `## Title ##` and other non-matching headings now end the previous section (before, only `## ` lines did).
- An indented heading ends the previous section at its `#`, so its indentation goes to the earlier body (upstream's write then drops the indent).
- The old "decision BEGIN in a fence opens no block" divergence is gone; upstream's rule makes it moot.

Verified with a differential fuzz against upstream's real `getDecisionSections` and `updateDecisionSections`, taken from the v1.57.4 tag into the gitignored `tmp/upstream-v1574/`:
- ~240k random decision bodies, built from headings, lists, fences, HTML, markers and setext lines.
- Reads, writes and errors are identical.

AC5 (scope added mid-task): with decisions on mdast, the CommonMark line tracker (`createFenceTracker`, about 240 lines) only served the title fallback for files with no frontmatter title. That fallback is extension-only; upstream leaves the title empty.
- It is now `titleHeading(body)`: the first top-level ATX `# ` heading that mdast finds outside marked blocks, called only when the title is missing.
- The tracker, `listContentColumn`, `THEMATIC_BREAK`, `HTML_BLOCK_OPENING` and `SECTION_KEYS` are removed. `htmlBlockStart` keeps only the mode `invalidChecklistMark` uses.
- `BodyScan.titleHeading` is gone.

The existing duplicate-section and marker-line refusal tests still pass unchanged.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Decision sections are now found exactly as upstream v1.57.4's `decisionSectionRanges` finds them:
- **Headings:** a section runs from one top-level depth-2 heading that mdast-util-from-markdown finds (ATX or setext) to the next, and only an exact `## Title` heading names a section.
- **Marked bodies:** parsing resumes after a marked body's END.

This replaces the hand-written CommonMark line tracker. The tracker's last other job, the fallback title for files with no frontmatter title, is now a small mdast helper (`titleHeading`) that runs only when the title is missing. That removes about 240 lines of CommonMark emulation from `sectionScanner.ts`.

Tests:
- New parser/writer cases pin upstream's real `updateDecisionSections` output for setext, tab and indented headings, and for an unfinished fence in a marked body.
- New title-heading cases cover headings inside fences, list items, blockquotes and marked blocks, and setext headings.
- A differential fuzz against upstream's own functions (~240k bodies) found no difference in reads, writes or errors.
- `bun run test` (1297 passed), lint and typecheck are clean.
<!-- SECTION:FINAL_SUMMARY:END -->
