---
id: TASK-167.13
title: Group documents by folder in the Docs tab
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.48.0
parent_task_id: TASK-167
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream v1.48 (54bc46ff) groups docs in `backlog/docs/` subfolders into collapsible folders in the web navigation. The extension reads docs recursively but lists them flat.

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/web/lib/docs-tree.ts` and `src/web/components/SideNavigation.tsx` for ordering (folders before files? by title or filename?), nesting depth and default collapse state.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The Docs tab shows documents in subfolders under collapsible folder rows, nested to any depth, with upstream's ordering
- [ ] #2 Top-level documents still appear at the root
- [ ] #3 Search within the Docs tab still finds documents in folders and reveals them
- [ ] #4 Unit tests cover building the tree; Playwright tests cover expanding folders and opening a nested doc; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
