---
id: TASK-177
title: >-
  Find task sections with upstream's rules instead of the CommonMark line
  tracker
status: Done
assignee: []
created_date: '2026-12-13T22:24:00Z'
updated_date: '2026-12-14T03:34:00Z'
labels:
  - upstream-parity
dependencies:
  - TASK-174
priority: medium
type: chore
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
TASK-174's shared section scanner (src/core/sectionScanner.ts) finds `## ` headings with a CommonMark line tracker (code fences, HTML blocks, list items, lazy continuation), checked against mdast-util-from-markdown by fuzzing. That is stricter than upstream, and ten Codex passes kept finding CommonMark edge cases in it. The goal is compatibility with upstream, parser quirks included, not more accurate Markdown parsing.

Upstream v1.57.4 (src/markdown/structured-sections.ts) finds task sections like this:
- Marked text sections: `findSentinelBlocks` (exact `## Title` line, BEGIN after blank lines only, same-family depth counting, no fence awareness).
- Unmarked text sections (Description, Plan, Notes, Final Summary): `legacySectionRegex` / `sectionHeaderRegex`, i.e. `## Title` up to the next `## <known section title>` line or the end of the file. Known titles come from section-titles.ts (base titles plus variants such as "Implementation Notes (Optional)", "Notes", "Notes & Comments (Optional)"). Ranges are skipped where they overlap another section's ranges (`getStructuredSectionRanges`).
- Checklists: `resolveChecklistSentinels` + `findChecklistHeaderStart` for marked blocks; unmarked ones run from `## Acceptance Criteria` / `## Definition of Done` to the next `##` line of any kind (`findTopLevelHeadings`), outside other families' marker ranges.
- Before rewriting an unmarked section, `mustKeepLegacySection` parses its text with mdast-util-from-markdown and refuses the edit (unless the new text keeps the old) when a real `##` heading is inside, with upstream's "Cannot replace {Title} without section markers" message. This needs mdast-util-from-markdown (upstream pins 2.1.0) as a runtime dependency.

Port these (upstream is MIT) so the parser and writer still share one scan, and drop the line tracker from section finding where upstream has no equivalent. Reassess each documented divergence in the scanner's header comment (fenced BEGIN, short Plan/Notes/Summary titles, checklist block after other text, first-line indentation) against "match upstream unless there is a clear, documented reason". Rewrite the sectionScanner tests that encode the stricter behavior. The three open findings from TASK-174's tenth Codex pass (an HTML block in a list item outliving the item, HTML on a list marker line, indented code then `2. more` hiding `   ## Decision`) are in this class and need no separate fix once this lands.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Unmarked Description/Plan/Notes/Final Summary sections end where upstream's legacySectionRegex ends them (next known section title or end of file), code fences and lists included
- [x] #2 Unmarked AC/DoD sections end at the next ## line, as upstream's findTopLevelHeadings does
- [x] #3 Rewriting an unmarked section whose text holds a real ## heading (per mdast-util-from-markdown) is refused with upstream's message, unless the new text keeps the old
- [x] #4 BacklogParser and BacklogWriter still share one scan, so an edit replaces exactly the text the UI showed
- [x] #5 Each remaining divergence from upstream is listed with its reason in the scanner header and AGENTS.md
- [x] #6 Upstream task fixtures still save back byte-for-byte
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Ported upstream v1.57.4's task-section rules into sectionScanner, checked against upstream's own code: I ran `getStructuredSections` and `parseAllCriteria` from v1.57.4's structured-sections.ts (copied into a scratch dir) on generated bodies and compared them with BacklogParser.

- Text sections (taskTextSections): the candidate model from getStructuredSectionRanges and extractStructuredSection. A heading is `## Title` with the full title only, unindented. An unmarked section ends at the next `## <known title>` line, including the variants such as `## Notes`; fences and lists are ignored. Ranges are collected in key order: marked candidates first, then unmarked ones that overlap nothing collected. A key reads its first candidate that doesn't start inside another key's range.
- Upstream quirk kept, per the match-upstream guidance: the first line after an unmarked text heading never ends it (regex backtracking), so an empty section takes in the next heading. For example, `## Description` then `## Implementation Plan` reads as a description "## Implementation Plan...", with no plan.
- Checklists are found apart from text sections (findTopLevelHeadings): the next `##` line ends them. Comments sections end at the next `##` line.
- Short titles `## Plan`/`## Notes`/`## Summary` are no longer read as sections. That was an extension-only divergence; upstream ignores them.
- Ambiguous AC/DoD markers now show no items and the toggle does nothing, as upstream's parseChecklist (the writer already refused them).
- Writer: rewriting an unmarked text section that holds a real `##` heading (mdast-util-from-markdown 2.1.0, pinned as upstream does) throws upstream's "Cannot replace X without section markers" message, unless the new text keeps the old, in which case it stays unmarked (mustKeepLegacySection).
- Writer: a rewritten unmarked section keeps its blank lines before the next section. Before this change, converting one to marked dropped the blank line.
- Writer: before adding a section after an empty unmarked text section at the end of the body, the writer gives that section an empty marker pair. Otherwise, under upstream's reading, the empty section would take in the new one. The write-back check found this; upstream's writer drops empty sections instead.
- tsconfig module Node16 → Node20 so TypeScript accepts importing the ESM-only mdast package (esbuild bundles it as CJS; tsc is noEmit only). The production bundle grows from 323 KB to 420 KB. ThirdPartyNotices regenerated.
- Decisions keep the CommonMark line tracker (scanBody(body, 'decision')) until TASK-178. Of the three open findings from TASK-174's tenth Codex pass, the two about HTML blocks and list items no longer apply to tasks. The `## Decision` one belongs to TASK-178.

Comparison with upstream's code:
- Reading, realistic bodies: 0 differences over 60,000 bodies, excluding known headings quoted inside marker blocks.
- Reading, adversarial bodies (fenced and indented headings, variants, empty and repeated sections): 0 differences over 20,000 bodies, excluding repeated checklist sections.
- Reading, with stray markers added: the 10 differences out of 20,000 all came from headings inside marker blocks.
- Writing: after one of our writes, upstream's parser reads the edited section exactly as written in 8,000 random bodies (about 1,080 edits were refused because the section held a real `##` heading). The other sections read as before, except in two of those bodies, both chains of empty sections, where the write makes a previously swallowed section visible again, as upstream's own writer would.

Kept divergences (scanner header and AGENTS.md):
- A marker block owns its text.
- Text headings are found only at line start: upstream's reader regex is unanchored, but its writer's is anchored.
- A checklist block after prose is still its marked body.
- Only the first checklist section of a kind is read; upstream merges them.
- The first-line indentation of section text is kept.
- Comparing old and new text for an unmarked section also collapses blank lines in code fences.
- A decision's BEGIN inside a code fence opens no block.

Unit: 1239 passed; lint, typecheck, depcheck and licenses clean.

Review follow-ups:
- **/simplify:** these changed no behavior.
  - One task key list now drives the known titles and TASK_RULES; the per-key title regexes are gone.
  - The heading lookup runs once per `##` line, and taskTextSections compares stored keys instead of rerunning regexes.
  - A shared headingSection helper builds heading sections.
  - legacySectionHeading skips the mdast parse when no line could be a level-2 heading.
  - The checklist finder applies the ambiguous-marker rule, so a toggle scans once. Saving the (empty) items shown for ambiguous markers is no longer refused.
- **Skipped from /simplify:** splitting scanBody's decision path out (TASK-178 removes it) and merging the two task walkers (the upstream comparison verified them as they are).
- **Security review:** no findings.
- **Local Codex review:**
  - Fixed: insertSection now strips only blank lines after its anchor, so an indented line after a marked section keeps its indentation.
  - Fixed: closeEmptySection marks only the empty heading the parser reads for its key. A repeated empty heading is dropped instead, as upstream's writer drops empty sections.
  - Fixed: a task block quoted in a code fence keeps the fence open for the `# ` title fallback.
  - Declined: appending a known title such as `## Notes` to an unmarked section that has a real heading keeps it unmarked, and the next read ends the section there. Upstream's mustKeepLegacySection makes the same startsWith check and writes it the same way, so a refusal would be stricter than upstream.
- After the fixes: 1242 unit tests pass, and the comparisons against upstream give the same results.

Codex passes 2 and 3:
- **Fixed:** closeEmptySection decides from the whole body which empty heading to mark. It drops an empty heading only when it repeats a section read elsewhere, and leaves alone one that another section reads as its text.
- **Fixed:** every `## Comments` line starts a Comments section, so marked comments after an empty Comments heading are read, as upstream's parseComments does.
- **Fixed:** legacySectionHeading drops leading blank lines and allows a leading BOM before its fast path, as upstream's regex and mdast do.
- **Fixed:** keepsLegacyText keeps first-line indentation, so indenting a heading into code doesn't count as keeping it.
- **Root fix for the empty/repeated-heading class:** the writer now re-reads the edited body. A save after which a text section would not read back as sent (or, if unsent, as before) is refused, and nothing is written. This also covers the earlier declined case, a known title appended to kept unmarked text. Upstream's writer would write these; refusing loses nothing.
- **Write comparison:** 0 mismatches against upstream's reading on 3 seeds × 4,000. About 30 more refusals per 4,000 adversarial bodies.

Codex passes 4 and 5:
- **Fixed:** the read-back check also covers checklists. A sent checklist must read back as sent, and an unsent one keeps its items, so kept text holding a stray AC marker can no longer empty the AC list.
- **Fixed:** the read-back check also covers comments: the marked comments shown must stay the same.
- **Fixed:** an unsent text section that took in an edited checklist may change with it, as a toggle changes it. This applies only when the checklist really changes.
- **Fixed:** a Comments heading inside a text section's range is that section's text, as upstream's parseComments skips it.
- **Follow-up TASK-179:** merged legacy lists can share an item `#N`, and a toggle flips both. That is the existing, tested behavior; upstream numbers items by position.
- **Follow-up TASK-180:** Escape can't revert an autosaved append to an unmarked section with a real heading, because the keep-old-text rule refuses the revert. No data is lost.
- **Declined:** the quadratic overlap check, which needs thousands of alternating headings in one body to matter.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Task sections are now found with upstream v1.57.4's rules, so the extension reads and edits the same text the Backlog.md CLI and web UI do, quirks included.

- **Text sections** (Description, Plan, Notes, Final Summary) use a port of upstream's candidate model (getStructuredSectionRanges and extractStructuredSection). A heading must be `## Title` with the full title. An unmarked section ends at the next `## <known title>` line, even inside a code fence or list, and an empty one takes in the heading after it.
- **Checklists** end at the next `##` line. They're found independently of text sections, and ambiguous markers show no items, as in upstream.
- **`## Plan`, `## Notes` and `## Summary`** are no longer read as sections, matching upstream.
- **Refusal:** the writer refuses to rewrite an unmarked section whose text holds a real `##` heading, checked with mdast-util-from-markdown as upstream does. It uses upstream's error message, and allows the save when the new text keeps the old.
- **Writer fixes:** a rewrite keeps the blank line before the next section. An empty trailing section gets empty markers before a new section is added after it, so the new section isn't swallowed.
- **Decisions** keep the CommonMark tracker until TASK-178.

Compared against upstream's own code: the parser matched on 60,000 realistic bodies, and our writes read back correctly in upstream's parser. The remaining differences are the kept divergences, which are listed in the scanner header and AGENTS.md.

New runtime dependency: mdast-util-from-markdown 2.1.0, pinned as upstream does. It adds about 97 KB to the production bundle. tsconfig moves to Node20 module resolution so the ESM import typechecks.

Review follow-ups:
- **Read-back check:** the writer re-reads every body edit before saving. If any text section would read back differently from what was sent (or, for unsent sections, from before), it refuses the save and writes nothing. This covers what upstream's empty-heading and known-title quirks could otherwise hide.
- **Empty headings:** when a section is added after an empty heading, the writer marks that heading if it is the section shown for its key. It drops the heading if it only repeats one shown elsewhere.
- **Comments:** marked comments after an empty Comments heading are now read.
<!-- SECTION:FINAL_SUMMARY:END -->
