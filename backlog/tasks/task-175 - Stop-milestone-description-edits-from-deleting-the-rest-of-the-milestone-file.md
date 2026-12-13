---
id: TASK-175
title: Stop milestone description edits from deleting the rest of the milestone file
status: To Do
assignee: []
created_date: '2026-12-13T20:24:00Z'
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
- [ ] #1 Editing a milestone's description replaces only the text the parser shows for it; sections and text after it survive byte-for-byte
- [ ] #2 A milestone with no Description section gets one added without losing its existing body
- [ ] #3 The milestone parser and writer find the description with the shared section scanner, matching upstream v1.57.4's milestone format (markers if upstream writes them), with any divergence documented
- [ ] #4 Regression tests cover a milestone with a section after Description and one without a Description heading; bun run test, lint and typecheck pass
<!-- AC:END -->
