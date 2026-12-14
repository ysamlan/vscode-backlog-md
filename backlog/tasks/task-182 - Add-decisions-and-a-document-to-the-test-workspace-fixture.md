---
id: TASK-182
title: Add decisions and a document to the test workspace fixture
status: Done
assignee:
  - '@claude'
created_date: '2026-12-14T19:59:00Z'
updated_date: '2026-12-14T20:05:00Z'
labels: []
dependencies: []
priority: medium
type: chore
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The e2e/CDP test workspace (src/test/e2e/fixtures/test-workspace) has tasks, drafts and archived tasks but no decisions or documents, so F5 testing, CDP tests and screenshots never exercise the Decisions and Docs views. TASK-178 rewrote how decision sections are read, so the fixture should hold decisions in both upstream formats.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A marked decision (status accepted, all four sections) written by upstream Backlog.md v1.57.4's own CLI
- [x] #2 A pre-v1.56 decision without section markers (written by upstream v1.55.3's CLI, sections filled in), status proposed
- [x] #3 One document written by upstream v1.57.4's CLI
- [x] #4 The parser reads every section of both decisions and the document (unit test against the fixture files)
- [x] #5 Existing CDP/e2e tests and screenshot script are unaffected
- [x] #6 The fixture keeps LF line endings in every checkout (.gitattributes), so the byte-exact tests also pass on Windows with core.autocrlf=true
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
- decision-1 (PostgreSQL, accepted, marked) and doc-1 (Architecture Overview, guide, tags, a mermaid diagram) were made with upstream v1.57.4's CLI (tmp/upstream-1574) in a scratch copy of the fixture; the CLI's milestone migration (config.yml rewrite, backlog/milestones/) was left out.
- decision-2 (JWT sessions, proposed) was made with upstream v1.55.3's CLI (the global `backlog`), which writes Context/Decision/Consequences without markers and no Alternatives; the section text was filled in by hand.
- Dropped the planned setext Consequences heading: upstream v1.57.4's getDecisionSections only names a section by an exact `## Title` line, so a setext heading ends the previous section and its text is never read (an edit then adds a second Consequences). Upstream-faithful, already unit-tested in TASK-178, but in a manual-testing fixture it would look broken.
- Expected values in testWorkspaceFixture.test.ts are upstream v1.57.4's getDecisionSections / updateDecisionSections output for these files (run on the fixture files directly).
- test:cdp (12/12) passes with the new files; test:e2e does not open the fixture; scripts/screenshots/generate.ts uses it but never opens Docs or Decisions.

Local Codex review (P2): on a Windows checkout with core.autocrlf=true the fixture would be CRLF, and the writer keeps a file's line endings, so the byte-exact edit assertion and the mermaid assertion would fail. Added .gitattributes `src/test/e2e/fixtures/test-workspace/** text eol=lf` (the fixture stands for upstream's LF files; scoped to the fixture only). Verified with a core.autocrlf=true clone: fixture files have no CR, other sources are CRLF as before.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The test workspace fixture now has two decisions and a document, written by upstream's own CLIs: a marked v1.57.4 decision, an unmarked pre-v1.56 decision, and a guide with tags and a mermaid diagram. A new unit test reads them with BacklogParser and checks the first edit of the unmarked decision against upstream's updateDecisionSections bytes. bun run test (1306), lint, typecheck and test:cdp (12) pass.
<!-- SECTION:FINAL_SUMMARY:END -->
