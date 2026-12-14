---
id: TASK-178
title: Find decision section headings with mdast as upstream does
status: To Do
assignee: []
created_date: '2026-12-13T22:24:00Z'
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
- [ ] #1 Unmarked decision section boundaries come from mdast-util-from-markdown depth-2 headings, as upstream's decisionSectionRanges
- [ ] #2 Parsing resumes after each marked block's END, so a marked body owns its Markdown
- [ ] #3 Upstream decision fixtures still save back byte-for-byte
- [ ] #4 Existing duplicate-section and marker-line refusals still hold
<!-- AC:END -->
