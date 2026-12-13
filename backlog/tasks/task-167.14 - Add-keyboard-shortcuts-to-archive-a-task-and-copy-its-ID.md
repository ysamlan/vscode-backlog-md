---
id: TASK-167.14
title: Add keyboard shortcuts to archive a task and copy its ID
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.45.0
  - TASK-130
  - TASK-94
parent_task_id: TASK-167
priority: low
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream's TUI added shortcuts to yank (copy) a task ID and to archive a task, with a confirmation, in v1.45 (ebcf5f47). The extension's Tasks view has keyboard navigation (TASK-130) and a shortcuts popup, but no archive or copy-ID shortcut.

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/ui/board.ts`, `src/ui/components/confirm-popup.ts` and `src/utils/clipboard.ts` for the keys, what is copied, and the confirmation. Pick keys that fit the extension's existing scheme (TASK-130) and keep them compatible with customizable shortcuts if TASK-94 lands. Copy through the extension host (`vscode.env.clipboard`), not the webview.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 With a task card or list row focused, a shortcut copies the task ID to the clipboard and shows a confirmation toast
- [ ] #2 Another shortcut archives the focused task after a confirmation, using the existing archive flow; it does nothing for read-only or already-archived tasks
- [ ] #3 Both shortcuts are listed in the keyboard shortcuts popup
- [ ] #4 Playwright tests cover both shortcuts and the messages sent; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
