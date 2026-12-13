---
id: TASK-173
title: Warn about duplicate task IDs
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.48.0
  - TASK-167.3
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up deferred in TASK-167.3. Upstream v1.48 (82938ac1) detects task IDs claimed by more than one file (for example after a merge) and shows a warning in the web UI, with a doctor command to help resolve them. The extension silently picks one record (board records win over archived ones in dependency lookup).

Research upstream first (AGENTS.md behavior alignment policy): at the `v1.57.4` tag, `src/utils/duplicate-detection.ts`, `src/web/components/DuplicateIdWarning.tsx` and the doctor command in `src/cli.ts` for which folders count, how IDs are compared (canonical, zero padding), and what the warning offers. The extension can point users to upstream's doctor command rather than reimplementing fixes.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Task IDs claimed by more than one file across the folders upstream checks are detected, comparing IDs as upstream does
- [ ] #2 The Tasks view shows a warning listing each duplicate ID and its files, which can be opened
- [ ] #3 The warning points to upstream's doctor command for resolving duplicates
- [ ] #4 Unit tests cover detection; a Playwright test covers the warning; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
