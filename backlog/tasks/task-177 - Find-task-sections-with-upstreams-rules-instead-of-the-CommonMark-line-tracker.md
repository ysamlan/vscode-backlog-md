---
id: TASK-177
title: >-
  Find task sections with upstream's rules instead of the CommonMark line
  tracker
status: To Do
assignee: []
created_date: '2026-12-13T22:24:00Z'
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
- [ ] #1 Unmarked Description/Plan/Notes/Final Summary sections end where upstream's legacySectionRegex ends them (next known section title or end of file), code fences and lists included
- [ ] #2 Unmarked AC/DoD sections end at the next ## line, as upstream's findTopLevelHeadings does
- [ ] #3 Rewriting an unmarked section whose text holds a real ## heading (per mdast-util-from-markdown) is refused with upstream's message, unless the new text keeps the old
- [ ] #4 BacklogParser and BacklogWriter still share one scan, so an edit replaces exactly the text the UI showed
- [ ] #5 Each remaining divergence from upstream is listed with its reason in the scanner header and AGENTS.md
- [ ] #6 Upstream task fixtures still save back byte-for-byte
<!-- AC:END -->
