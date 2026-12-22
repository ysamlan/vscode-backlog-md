---
id: TASK-167.11
title: Link task IDs in rendered task markdown
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-22T14:09:57Z'
field_updated_at:
  content: '2026-12-22T14:09:57.128Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.50.0
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/web/utils/task-id-links.ts
parent_task_id: TASK-167
priority: medium
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream v1.50 (5cc69b61) turns task IDs in rendered markdown into links to the task. In the extension, task IDs are links only in the raw Markdown editor (BacklogDocumentLinkProvider), not in the rendered description, plan, notes or summary.

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/web/utils/task-id-links.ts` for the ID pattern, which IDs are linked (only known tasks?), and where linking is skipped (code spans, code blocks, existing links). Reuse the extension's canonical ID matching (`canonicalTaskId`, configured prefix, zero padding) and its existing message path for opening a task.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Task IDs in rendered description, plan, notes, final summary (and comments once shown) become links when they name a known task, matching upstream's rules
- [ ] #2 IDs inside code spans, code blocks and existing links are left as they are
- [ ] #3 Clicking a link opens that task in the task detail view, including archived tasks
- [ ] #4 Linking goes through the existing markdown sanitization and does not weaken the webview CSP
- [ ] #5 Unit tests cover the linking rules; a Playwright test covers clicking a link; bun run test, lint, typecheck and test:playwright pass
- [ ] #6 Cover 2.0.5 double-bracket mentions such as [[TASK-1]], duplicate canonical IDs, scoped targets and completed history. Leave unresolved names readable and coordinate with TASK-184.15.
<!-- AC:END -->
