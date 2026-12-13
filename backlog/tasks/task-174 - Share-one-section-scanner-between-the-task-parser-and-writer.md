---
id: TASK-174
title: Share one section scanner between the task parser and writer
status: Done
assignee: []
created_date: '2026-12-13T16:33:00Z'
updated_date: '2026-12-13T20:57:00Z'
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
- The code-fence/HTML/list tracker moved here from taskComments.ts.

Users:
- `BacklogParser.parseTaskContent` and `parseDecisionContent` replace their line state machines with the scan.
- `BacklogWriter` uses it for sectionText, one shared `replaceSectionText` (behind the description, checklist and structured updates), checklist merging, insertSection anchors, the checklist toggle range and decisionSectionRanges. All the `indexOf` marker lookups are gone.

Rules (upstream v1.57.4 `structured-sections.ts`):
- Markers are whole unindented lines, with trailing whitespace allowed.
- Same-family BEGIN/END pairs are depth-counted (`findSentinelBlocks`). Other families' blocks inside are skipped whole, as `resolveChecklistSentinels` masks foreign blocks. A BEGIN with no END is text.
- A marked body counts when its BEGIN is in the section's own family and follows the heading and blank lines only.
- Any other paired block is opaque text.
- Headings are `## ` indented 0-3 spaces, outside fences, raw HTML and list items. List content columns follow CommonMark tab stops, and `- - -` thematic breaks are not list items.
- Titles must match whole.
- Checklist items inside a foreign block are neither read, toggled nor replaced (`parseChecklist` masking).
- A checklist edit merges the submitted items into the existing text, as `composeChecklistBody` does, keeping prose and example blocks. Text containing anything other than items replaces the section as given.

Divergences, documented in the module header:
- A marker inside a code fence is text.
- The short `## Plan`/`## Notes`/`## Summary` titles are kept, because BacklogWriter.test covers the legacy `## Notes` variant.
- A checklist section takes its own block anywhere in the section as its marked body, so prose its items-only editor can't show is kept.
- A task section's text keeps its first line's indentation, so an indented marker example stays an example when saved back. Upstream trims it. Decisions still trim as upstream does, and the decision writer refuses marker lines.

Behavior changes now that both sides agree:
- HTML comment lines in sections are shown. Before, they were hidden yet replaced by edits.
- Several sections of one key are no longer concatenated: the one the writer edits is shown.
- Items after a checklist's END marker are not read, as in upstream.
- The `# Title` fallback is the first `# ` heading outside code fences and blocks.
- A toggle with no checklist section changes nothing; before, it rewrote matches across the whole file.
- The toggle scans only the body after the frontmatter.

Tests:
- `src/test/unit/sectionScanner.test.ts` has 32 tests.
- No-op round trips of upstream's full task, comments task and decision fixtures are in upstreamTaskFormat.test and upstreamCommentsDecisions.test.
- Every new parser/writer test failed against the code it fixes.
- The regression tests from TASK-167.5 are unchanged and pass.

Review history:
- /simplify (4 reviewers): shared helpers replace 4 copied slicers and 2 title lookups; dead exports removed.
- Local Codex pass 1: 6 findings fixed (title fallback, checklist prose, whole-file toggle, foreign-block items, thematic breaks, fenced titles).
- Local Codex pass 2: 4 findings fixed (example blocks kept on checklist save, END quoted in a foreign block, first-line indentation, tab-stop columns).
- Skipped as minor (< 1 ms per save): `htmlBlockStart` allocations (moved code), repeated scans within one updateTask.
- Follow-ups filed: TASK-175 (milestone description edits delete the rest of the file) and TASK-176 (the toggle regex misses items the parser shows).
- Security review (the standard /security-review via subagent): no findings.
- Checks: unit 1165 passed, lint and typecheck clean, CDP 12/12 passed (before the review fixes).

Local Codex pass 3: 6 findings fixed.
- P1: pass 2's recursive foreign-block skipping took exponential time on alternating unmatched markers (24 markers took 16 ms, and the time doubles about every 4 markers). Markers are now paired once per scan (`markerPairs`), and `blockEnd` honors a nested foreign block only while the enclosing block still closes; otherwise it falls back to same-family counting (`findSentinelBlocks`). That's polynomial at worst.
- P2: the same fallback stops a comment quoting `<!-- AC:BEGIN -->` from swallowing the sections after it.
- P2: a section edit whose text has the section's own marker as a whole line (outside foreign blocks) is refused, as upstream's assertSectionInputHasNoMarkerLines does, with upstream's message. One case is a legacy checklist whose kept fenced example would close the new block.
- P2: when the frontmatter has no title and the body changes, the parsed title is written to the frontmatter, so a `# ` title that ends up inside new markers is kept.
- P2: an ordered item numbered other than 1, or an empty item, no longer interrupts a top-level paragraph (CommonMark).
- P3: CRLF leading blank lines are stripped from section text.

Local Codex pass 4: 4 findings fixed.
- P1: two foreign quotes in different sections (a PLAN:BEGIN quoted in Description, a PLAN:END quoted in a later comment) paired across the real DESCRIPTION:END, so a description edit deleted the Comments heading. A foreign pair is now skipped only when every third-family marker inside it also pairs inside it (`containedPair`).
- P2: `foreignBlockRanges` follows code fences, as scanBody does, so a BEGIN and END in separate code examples no longer hide the checklist items between them.
- P2: an empty list item (`-` alone) ends at the next blank line (CommonMark), so an indented `## ` heading after it is a section. A multi-paragraph item still stays open (test).
- P2: the toggle finds the body from the `---` delimiters (`bodyStart`), not from the rewrite-schema YAML parse, which returned the whole file for readable but non-rewritable YAML and so scanned the YAML.
- Scaling check: 2000 mixed markers scan in under 3 ms.
- Unit tests: 1176 passed; lint and typecheck clean.

Local Codex pass 5: 3 findings fixed.
- P2: markers in code examples were still paired, so a fenced AC:BEGIN in Description and a fenced AC:END in Notes let the Description block run past its END, and an edit deleted Notes. `markerPairs` now follows fences: a fenced marker is text. The one exception is an END whose family has an open unfenced BEGIN, as before and as upstream.
- P2: an autolink or inline HTML line (`<https://…>`) counts as paragraph text again; only an HTML block ends a paragraph.
- P2: `containedPair` was cubic on crossing pairs. Old code: 0.6 s at 800 markers, 39 s at 3200. Each pair's crossing families are now computed once per scan: 34 ms at 800, 0.47 s at 3200.
- `foreignBlockRanges` uses the fence-aware pairs instead of its own tracker.
- The new tests (one round-trip edit, one autolink, one crossing-pairs timing) all fail on the old code. sectionScanner.test now has 47 tests; unit total 1180 passed; lint and typecheck clean.

Local Codex pass 6: 3 findings fixed.
- P1: a fenced END could still close a quoted BEGIN earlier in the body. Pass 5 let a fenced END close its open family so that an unclosed fence inside a block would end with the block, but it also applied this to fences that do close. Now only a fence that runs to the end of the body (`unclosedFrom`) gets that treatment; an END in a closed fence is always text.
- P2: an HTML block closed on its own line (`<!-- note -->`, type 1-5) ends a paragraph, so a following `2. ```js` item opens a list and its fence closes in the item.
- P2: description, plan, notes and final summary text is checked line by line for its own markers, as upstream's assertSectionInputHasNoMarkerLines does. Upstream doesn't run that check on checklists, so the extension's checklist check still ignores other families' blocks.
- Tests: 4 new (3 fail on the old code; the unclosed-fence one is a guard). Unit total 1184 passed; lint and typecheck clean; crossing-pair timing unchanged.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The task parser, the decision parser and the writer now find sections with one shared scan, `src/core/sectionScanner.ts`, ported from upstream v1.57.4's rules. Before, each had its own scanner, and an edit could replace text the UI never showed.

Fixes the four gaps left from TASK-167.5:
- markers quoted in a comment
- heading titles matched by substring
- `## ` lines inside list items
- nested same-family markers, now depth-counted

Checklist edits now merge the submitted items into the section as upstream does, so prose and example blocks are kept. A section edit that would add its own marker line is refused, as upstream refuses it.

Other fixes: HTML comment lines in sections are shown (they used to be hidden yet dropped on save), and repeated sections show the one the writer edits.

Kept divergences, documented in the module header and AGENTS.md:
- markers inside code fences are text
- the short Plan/Notes/Summary titles count
- a checklist's marker pair counts anywhere in its section
- task section text keeps its first line's indentation
<!-- SECTION:FINAL_SUMMARY:END -->
