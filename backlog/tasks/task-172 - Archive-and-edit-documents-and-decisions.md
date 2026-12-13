---
id: TASK-172
title: Archive and edit documents and decisions
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
labels: []
dependencies:
  - TASK-167.5
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.56.0
  - TASK-167.3
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Follow-up deferred in TASK-167.3. Upstream v1.54 (71f7d3e0) added Archive buttons to the web document and decision pages, and v1.56 (6bad2e63) added decision `superseded_by` and `updated_date`, with decision editing. The extension shows documents and decisions read-only. Its writer already has document and decision update functions (TASK-167.5 made decision writes keep upstream's section markers), but no UI calls them.

Research upstream first (AGENTS.md behavior alignment policy): at the `v1.57.4` tag, `src/web/components/RecordArchive.tsx`, `DecisionDetail.tsx`, `DocumentationDetail.tsx`, `updateDecisionFromInput` in `src/core/backlog.ts` (superseded_by validation: must exist, not itself) and the archive paths (`archive/docs/`, `archive/decisions/`; IDs are never reused).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Documents and decisions can be archived from their detail view, moving to upstream's archive folders and keeping their IDs
- [ ] #2 Decision status, sections and superseded_by can be edited, validated as upstream validates them; edits stamp updated_date only when something changes
- [ ] #3 Document title, type, tags and body can be edited in upstream's format
- [ ] #4 Unit tests on a temporary backlog compare written files with upstream fixtures; Playwright tests cover the UI; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
