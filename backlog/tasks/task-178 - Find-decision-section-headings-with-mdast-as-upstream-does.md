---
id: TASK-178
title: Find decision section headings with mdast as upstream does
status: Done
assignee: []
created_date: '2026-12-13T22:24:00Z'
updated_date: '2026-12-14T19:52:00Z'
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

/simplify (8bf3fcd):
- Decisions now have upstream's own API, `decisionSectionRanges(body)` returning `{key, bodyStart, bodyEnd, marked}`. The parser reads the first of each key, as `getDecisionSections` does, and the writer is keyed by section key. Decisions no longer pass through `scanBody` (the `rules` parameter, findSection's decision branch and the optional `BodySection.key` are gone).
- `BacklogParser` caches parsed decisions by file text, not mtime, so a same-millisecond edit is never missed.
- Skipped: reusing `familyPairs` in `decisionBlocks`, to keep that function a line-for-line port of upstream.

Local Codex review (3 × P2):
- **Fixed:** an unfinished fence inside a marked block hid the fallback `# ` title, so a title-less task vanished. Marked blocks are now blanked, offsets kept, before the title parse.
- **Fixed:** reparsing the rest of the body once per heading was quadratic (1280 ms for a 17 KB decision with 400 headings). `decisionSectionRanges` now takes every heading from one parse and parses again only after a marked body's END; the same case takes 14 ms. Offsets are identical: a top-level heading leaves the parser at top level. A differential fuzz against upstream's own functions confirmed it: 320k short bodies and 24k long ones, no differences.
- **Declined:** a decision whose heading is indented (` ## Context`) gets markers on its first edit, but upstream's `findSentinelBlocks` needs an unindented heading, so the next read shows the markers as text and the next edit is refused. Upstream v1.57.4 behaves identically (checked with its own `updateDecisionSections` twice). Per the match-upstream policy this is kept; nothing is lost, as the second edit is refused rather than written.

Local Codex review pass 2 (3 × P2, all fixed in eea060f):
- **BOM.** mdast leaves a leading byte order mark out of its offsets. With the single-parse change, a decision starting with a BOM read no sections, where upstream's parse-per-heading resynced. Upstream never sees a BOM (gray-matter strips it), so `decisionSectionRanges` and `titleHeading` now read the text after it and shift the ranges past it.
- **Bare CR.** A bare CR is a line break to mdast but not to the body lookup, so a range can come out inverted. Upstream's writer then corrupts the file; ours refuses, as it refuses other edits that would not read back.
- **Title masking.** `titleHeading` now masks only outermost blocks, so a pair of markers quoted in two separate blocks no longer hides the title between them.

Also found while checking these: decision text is now read with LF line breaks, as upstream's `getDecisionSections` reads it, so a CRLF decision saved back unchanged is a no-op.

The CR/CRLF fuzz of reads against upstream (200k cases, newline-normalized the same way) shows no differences.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Decision sections are now found exactly as upstream v1.57.4's `decisionSectionRanges` finds them:
- **Headings:** a section runs from one top-level depth-2 heading that mdast-util-from-markdown finds (ATX or setext) to the next, and only an exact `## Title` heading names a section.
- **Marked bodies:** parsing resumes after a marked body's END.
- **API:** `decisionSectionRanges(body)` returns upstream's own shape. The parser reads the first of each section, LF-normalized and trimmed, as `getDecisionSections` does. The writer is keyed by section key.

This replaces the hand-written CommonMark line tracker (about 240 lines). Its last other job, the fallback title for files with no frontmatter title, is now `titleHeading`, which parses with mdast and only when the title is missing.

Other changes:
- Parsed decisions are cached by file text.
- One mdast parse covers each stretch between marked bodies, rather than one per heading as upstream does. Offsets are identical, and a 400-heading decision drops from 1.3 s to 14 ms.
- A leading BOM is read as upstream's gray-matter pipeline reads it.
- An edit a bare CR would turn into a corrupting write is refused.

Verification:
- New tests pin upstream's real `updateDecisionSections` output for setext, tab and indented headings and for an unfinished fence in a marked body. They also cover CRLF round trips, the bare-CR refusal, the BOM and the decision cache.
- Title-heading cases cover fences, list items, blockquotes, marked and nested-quoted blocks, and setext headings.
- A differential fuzz against upstream's own functions found no difference in reads, writes or errors: ~560k bodies, short, long and CR/CRLF.
- `bun run test` (1303 passed), lint and typecheck are clean.
<!-- SECTION:FINAL_SUMMARY:END -->
