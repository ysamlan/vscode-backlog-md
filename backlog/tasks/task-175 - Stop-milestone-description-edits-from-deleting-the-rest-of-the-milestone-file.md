---
id: TASK-175
title: Stop milestone description edits from deleting the rest of the milestone file
status: Done
assignee: []
created_date: '2026-12-13T20:24:00Z'
updated_date: '2026-12-14T01:43:00Z'
labels:
  - writer
  - upstream
dependencies: []
references:
  - src/core/BacklogWriter.ts
  - src/core/sectionScanner.ts
  - TASK-174
priority: medium
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Found in TASK-174's /simplify altitude review. The milestone description writer (`BacklogWriter` milestone update, around the `descRegex = /^## Description\n\n[\s\S]*$/m` replace) replaces everything from `## Description` to the end of the file. With no `## Description` it replaces the whole body. A milestone file with any section after its description, or other text and no Description heading, loses that text on the first description edit.

The milestone parser (`BacklogParser.parseMilestoneFile`) reads differently: it stops at the next `## ` heading, matches any heading containing "description", and skips `<!--` lines. So what the UI shows and what an edit replaces disagree, which is the same bug class TASK-174 fixed for tasks and decisions.

Research upstream first (AGENTS.md behavior alignment policy): check how v1.57.4 serializes and updates milestone bodies (`src/markdown/serializer.ts`, the milestone code in `src/core/`, and whether milestones use `SECTION:DESCRIPTION` markers). Then read and write the milestone description through `sectionScanner` (`sectionText` / `findSection`), as tasks do.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Editing a milestone's description replaces only the text the parser shows for it; sections and text after it survive byte-for-byte
- [x] #2 A milestone with no Description section gets one added without losing its existing body
- [x] #3 The milestone parser and writer find the description with one shared finder in sectionScanner, matching upstream v1.57.4's milestone format and rule (no markers; upstream's extractSection regex), with any divergence documented
- [x] #4 Regression tests cover a milestone with a section after Description and one without a Description heading; bun run test, lint and typecheck pass
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Upstream research (v1.57.4): milestones have no SECTION markers. `serializeMilestoneContent` writes `## Description` + text; `parseMilestone` reads `extractSection(rawContent, "Description")`, a regex: the first `## Description` line (case-insensitive, trailing blanks), then everything up to the next `\n## ` or EOF, trimmed, with no code-fence awareness. Upstream has no operation that edits a milestone description (only create, and rename rewriting a default `Milestone: <old title>` description).

AC #3 reworded: the task scanner's `findSection`/`sectionText` model task sections (markers, CommonMark heading tracker), which is not how upstream reads milestones. Per the match-upstream guidance, a separate `milestoneDescriptionRange` in sectionScanner.ts ports upstream's regex instead, and both parser and writer use it.

Found while researching: `BacklogWriter.updateMilestone` has no callers, so the UI cannot edit a milestone description today and the data loss was latent. Fixed anyway so TASK-171 (rename/remove milestones) can build on it. Upstream's rename also rewrites a default `Milestone: <old title>` description; the extension's renameMilestone does not. That belongs to TASK-171.

Kept divergences: a frontmatter `description` (upstream ignores it) is read only when the body has no Description section. The writer refuses a description with a `## ` line, which would read back as a new section.

Unit 1220 passed; lint and typecheck clean.

/simplify (4 reviewers): fixed the class doc comment the helper displaced; moved the section-break rule (`milestoneHeadingLine`) and the reader (`milestoneDescription`) into sectionScanner so the writer's refusal, insertion and no-op checks follow the parser; the writer converts the description to LF first (CRLF text in a CRLF file got doubled carriage returns); the parser takes the body with `bodyStart`. Skipped: moving normalizeToLF out of the writer (import cycle), building createMilestone's section with the helper (adds the `## ` refusal to create). Security review (/security-review skill, analysis by subagent): no findings; milestone descriptions reach no HTML rendering path.

Local Codex review pass 1, 3 findings, all fixed: (P2) upstream's parseMarkdown trims the body before extractSection, so an indented `## Description` at the body's start counts; the range is now found in the trimmed body with offsets into the original. (P2) a missing Description section was inserted before the first `## ` line, which could be inside a code fence; it is now appended. (P3) an unchanged description that reads as a `## ` line (from an indented line) was refused; the no-op check now runs before the refusal. Unit 1224 passed; lint and typecheck clean.

Local Codex review pass 2: (P3) fixed: the closing heading is now found in the trimmed body too, as upstream does (a body ending `## ` reads its last line as `##` text). (P2) partly fixed: appending a missing section kept the body only after trimEnd; it now adds just the line breaks needed. Declined: `reconstructFile` adding a final newline and `restoreLineEndings` unifying mixed line endings. Every record writer (tasks, decisions, documents) shares that file-level normalization, so it is not specific to milestone descriptions. Unit 1226 passed; lint and typecheck clean.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Milestone descriptions are now read and written with one rule, upstream v1.57.4's `extractSection(rawContent, "Description")` on the trimmed body.

- `sectionScanner.milestoneDescriptionRange` finds the text from the first `## Description` line (any letter case) to the next `## ` line or the end of the trimmed body, as upstream's regex does: no markers, and no code-fence awareness. `milestoneHeadingLine` and `milestoneDescription` share the break rule and the trimmed read with the writer.
- The parser reads exactly that range. It no longer merges every heading that contains "description" or drops `<!--` lines, and it reads CRLF files. A legacy frontmatter `description` is used only when the body has no Description section.
- `updateMilestone` replaces only that range, so the rest of the body stays byte-for-byte. A body with no Description section gets one appended, an unchanged description writes nothing, and a new description with a `## ` line is refused.
- 24 tests in milestoneDescription.test.ts run on a real temporary backlog, including upstream's createMilestone output.
- AGENTS.md documents the milestone rule.
- Reviews: /simplify, the /security-review skill (no findings) and three local Codex passes (the last clean).

Note: `updateMilestone` has no callers yet, so the bug was latent. TASK-171 will wire up milestone editing, including upstream's rename rewrite of a default description.
<!-- SECTION:FINAL_SUMMARY:END -->
