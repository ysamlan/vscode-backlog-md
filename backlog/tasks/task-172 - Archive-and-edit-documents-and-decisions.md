---
id: TASK-172
title: Archive and edit documents and decisions
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-22T14:25:47Z'
field_updated_at:
  content: '2026-12-22T14:25:47.974Z'
labels: []
dependencies:
  - TASK-167.5
  - TASK-184.7
  - TASK-184.8
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.56.0
  - TASK-167.3
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/record-lifecycle.ts
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-links.ts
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
- [ ] #3 Edit document title and body, 1.x type and tags, and 2.x labels. Require an explicit action to erase a 2.x body and protect unsaved edits when navigating.
- [ ] #4 Unit tests on a temporary backlog compare written files with upstream fixtures; Playwright tests cover the UI; bun run test, lint, typecheck and test:playwright pass
- [ ] #5 Use configured decision capabilities and retain provenance (TASK-184.7 and TASK-184.8).
- [ ] #6 Cover the 2.x archive and restore lifecycle. Any permanent delete must clean unambiguous record links, including superseded_by, and report partial failures without changing unrelated text.
<!-- AC:END -->
