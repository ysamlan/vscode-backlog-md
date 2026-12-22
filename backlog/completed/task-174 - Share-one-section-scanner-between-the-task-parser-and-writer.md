---
id: TASK-174
title: Share one section scanner between the task parser and writer
status: Done
assignee: []
created_date: '2026-12-13T16:33:00Z'
updated_date: '2026-12-13T22:25:00Z'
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
New module `src/core/sectionScanner.ts`: `scanBody`/`scanSections` makes one pass over a task or decision body and returns each `## ` section, with its key, its range, and its marked body when it has one, plus the fallback `# ` title heading.
- `findSection` picks the section that reads and edits use. Task keys: the first marked one, else the first heading, as upstream's extractStructuredSection. Decision keys: the first heading, as upstream's getDecisionSections.
- `sectionText`/`sectionBodyRange` give its text.
- `foreignBlockRanges`/`withoutForeignBlocks` mask other families' blocks inside a section.
- `sectionContent` is the editor's text form.
- `bodyStart` finds the body from the frontmatter delimiters.
- The code-fence/HTML/list tracker moved here from taskComments.ts.

Users:
- `BacklogParser.parseTaskContent` and `parseDecisionContent` replace their line state machines with the scan.
- `BacklogWriter` uses it for sectionText, one shared `replaceSectionText` (behind the description, checklist and structured updates), checklist merging, insertSection anchors, the checklist toggle range and decisionSectionRanges. All the `indexOf` marker lookups are gone.

Marker pairing (upstream v1.57.4 `structured-sections.ts`, ported as is):
- Markers are whole unindented lines with trailing whitespace allowed (`tokenizeKnownSentinels`).
- Each family pairs on its own stack (`pairForeignFamily`). So a block ends at the same-family END at depth zero whatever other markers lie between (`findSentinelBlocks`), and nested same-family pairs are depth-counted.
- A checklist block (AC, DOD) pairs only its markers outside other families' merged ranges (`resolveChecklistSentinels`).
- Foreign masking inside a section uses the merged other-family ranges (`resolveKnownSentinelRanges`).
- Pairing ignores code fences, as upstream's does. A BEGIN with no END is text.

Sections:
- A marked body counts when its BEGIN is in the section's own family and follows the heading and blank lines only. Any other paired block is opaque text.
- Headings are `## ` indented 0-3 spaces, outside fences, raw HTML and list items. The list tracker follows CommonMark: tab-stop content columns, `- - -` thematic breaks, ordered items numbered other than 1 and empty items can't interrupt a paragraph, an empty item ends at a blank line, lazy continuation lines stay in their item, and autolinks are paragraph text while HTML blocks are not.
- Titles must match whole.

Edits:
- A checklist edit merges the submitted items into the existing text, as `composeChecklistBody` does, keeping prose and example blocks.
- Description, plan, notes and final summary text holding its own marker line is refused with upstream's message (assertSectionInputHasNoMarkerLines). Checklists, which upstream doesn't check, are checked outside other families' blocks.
- When the frontmatter has no title, a body edit writes the parsed title into it.

Divergences, documented in the module header:
- A BEGIN inside a code fence (outside any block) opens no block.
- The short `## Plan`/`## Notes`/`## Summary` titles are kept, because BacklogWriter.test covers the legacy `## Notes` variant.
- A checklist section takes its own block anywhere in the section as its marked body, so prose its items-only editor can't show is kept.
- A task section's text keeps its first line's indentation. Upstream trims it. Decisions still trim as upstream does.

Behavior changes now that both sides agree:
- HTML comment lines in sections are shown. Before, they were hidden yet replaced by edits.
- Several sections of one key are no longer concatenated: the one the writer edits is shown.
- Items after a checklist's END marker are not read, as in upstream.
- The `# Title` fallback is the first `# ` heading outside code fences and blocks.
- A toggle with no checklist section changes nothing; before, it rewrote matches across the whole file.
- The toggle scans only the body after the frontmatter.

Tests:
- `src/test/unit/sectionScanner.test.ts` has 69 tests.
- No-op round trips of upstream's full task, comments task and decision fixtures are in upstreamTaskFormat.test and upstreamCommentsDecisions.test.
- Every new parser/writer test failed against the code it fixes.
- The regression tests from TASK-167.5 are unchanged and pass.

Review history:
- /simplify (4 reviewers): shared helpers replace 4 copied slicers and 2 title lookups; dead exports removed. Skipped as minor: `htmlBlockStart` allocations and repeated scans within one updateTask.
- Security review (the standard /security-review via subagent): no findings.
- Local Codex passes 1-6 found 26 edge cases, all fixed with regression tests: title fallback, checklist prose and example blocks, the whole-file toggle, thematic breaks, tab stops, first-line indentation, CRLF, the paragraph rules, the toggle's frontmatter offset, and marker pairing.
- Passes 2-6 grew the pairing beyond upstream (foreign-block skipping, crossing checks, fence-aware pairing, unclosed-fence recovery). Each layer fixed one case and caused the next, including exponential and then cubic scan times.
- Pass 7 (5 findings) traced back to those layers, so they were replaced by upstream's per-family pairing as above. That fixed all 5 with about 80 fewer lines. 3200 crossing marker pairs now scan in 4 ms, against 0.47 s before and 39 s two passes earlier.
- Pass 7's lazy-continuation finding was fixed in the list tracker.
- One earlier test (fenced markers in two examples are not masked) now expects upstream's masking.
- Follow-ups filed: TASK-175 (milestone description edits delete the rest of the file) and TASK-176 (the toggle regex misses items the parser shows).
- Checks: unit 1188 passed, lint and typecheck clean. CDP 12/12 passed (before the review fixes; rerun on the final code below).

Local Codex pass 8: 4 findings, 3 fixed, 1 declined.
- Fixed (list and paragraph heuristics): an HTML block line after an item is no lazy continuation; a blockquote line is not paragraph text; an item's indented code or HTML comment is not continued lazily.
- Each case was checked against mdast-util-from-markdown, the parser upstream uses for decisions, installed in a scratch folder (not a project dependency).
- A differential fuzz of the scanner's top-level `## ` headings against mdast then found more: a lone tag (type 7) can't interrupt a paragraph; indented code is not paragraph text; a setext underline ends a paragraph; any raw-text end tag closes a `<pre>`/`<script>` block. Differences fell from 86 to 17 per 20,000 random bodies, and from 23 to 5 per 50,000 without blockquotes.
- Known approximations are documented in the module header: blockquote containers and tabs inside list items are not modeled, and setext headings are never sections, since upstream's task parser reads only `## `.
- Declined (P2): a PLAN:BEGIN quoted in Description and a PLAN:END quoted in Final Summary mask the AC markers between them. Upstream's resolveChecklistSentinels masks over the whole body the same way, so the CLI reads that checklist as unmarked too. Edits stay safe: an item edit is refused by the marker check and changes nothing.
- sectionScanner.test has 66 tests; unit 1199 passed; lint and typecheck clean.

Local Codex pass 9: 3 findings fixed.
- Checklist markers pair strictly, as upstream's resolveChecklistSentinels does. A repeated BEGIN, a stray END or an unclosed BEGIN makes them all ambiguous, so the section reads as unmarked, an item edit is refused, and a toggle stays inside the AC section.
- A list continuation line is classified relative to its item's column, so an indented `### ` subheading in an item ends the item's paragraph (checked against mdast).
- `withoutForeignBlocks` joins the kept slices in one pass: 8,000 masked blocks take 7 ms (Codex measured 280 ms before).
- Fuzz against mdast: 14 differences per 20,000 random bodies, 5 per 50,000 without blockquotes.
- sectionScanner.test has 68 tests; unit 1201 passed; lint and typecheck clean.

Local Codex pass 10: 4 findings, 1 fixed, 3 declined.
- Fixed (P2): a checklist edit, including adding the first checklist, is refused when the body's checklist markers are ambiguous. Before, adding AC beside a stray fenced `<!-- AC:END -->` wrote a block that reads as unmarked, so the next edit failed. This matches upstream's assertUnambiguousChecklistSentinels, with its messages. `scanBody` now reports `malformed` checklist keys.
- Declined: 3 findings in the line tracker's approximation of CommonMark: an HTML block in a list item that outlives the item, HTML on a list marker line, and indented code before a `2.` line. These are the same class as the fuzz differences against mdast. Checking upstream showed it finds unmarked task sections with a regex (`legacySectionRegex`, `findTopLevelHeadings`) and uses mdast only for decision headings and as a guard before rewriting an unmarked section, so the line tracker is already stricter than upstream. Decision (user, 2026-12-13): aim for compatibility with upstream, parser quirks included, not more accurate Markdown parsing. Filed TASK-177 (task sections with upstream's rules, plus the mdast guard) and TASK-178 (decision headings with mdast). AGENTS.md and the scanner header now say where heading detection diverges.
- Unit 1202 passed; lint and typecheck clean; CDP 12/12 passed on the final code.

Security review rerun on the final branch (the standard /security-review via subagent): no findings. It checked file and path handling (the branch adds none), the webview HTML path (section text still goes through sanitizeMarkdownSource and marked, both unchanged), the title written into frontmatter (js-yaml 4 dump escapes it) and the edit refusal paths.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The task parser, the decision parser and the writer now find sections with one shared scan, `src/core/sectionScanner.ts`. Before, each had its own scanner, and an edit could replace text the UI never showed.

Marker pairing is upstream v1.57.4's, ported as is: each family pairs on its own stack, and checklists mask other families' blocks. Heading detection is a CommonMark line tracker (code fences, raw HTML, list items), checked against mdast-util-from-markdown by fuzzing. That is stricter than upstream, which finds unmarked task sections with a regex and uses mdast only for decisions and as a guard on unmarked rewrites. Per the user's call to match upstream, quirks included, rather than parse Markdown more accurately, TASK-177 and TASK-178 move heading detection onto upstream's rules.

Fixes the four gaps left from TASK-167.5:
- markers quoted in a comment
- heading titles matched by substring
- `## ` lines inside list items
- nested same-family markers, now depth-counted

Checklist edits merge the submitted items into the section as upstream does, so prose and example blocks are kept. A text-section edit that would add its own marker line is refused, as upstream refuses it, and so is a checklist edit beside ambiguous checklist markers.

Other fixes: HTML comment lines in sections are shown (they used to be hidden yet dropped on save), and repeated sections show the one the writer edits.

Kept divergences, documented in the module header and AGENTS.md:
- heading detection (see above; TASK-177, TASK-178)
- a BEGIN inside a code fence opens no block
- the short Plan/Notes/Summary titles count
- a checklist's marker pair counts anywhere in its section
- task section text keeps its first line's indentation
<!-- SECTION:FINAL_SUMMARY:END -->
