---
id: TASK-167.9
title: Show task comments and add new ones
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-22T14:25:47Z'
field_updated_at:
  content: '2026-12-22T14:25:47.807Z'
labels: []
dependencies:
  - TASK-167.5
  - TASK-184.2
  - TASK-184.3
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.46.0
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/utils/task-comment.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/markdown/structured-sections.ts
parent_task_id: TASK-167
priority: medium
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream added task comments across CLI, MCP and the web UI in v1.46 (51e74170). TASK-167.5 parses them into `Task.comments` but the extension does not show them or let users add one.

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/markdown/structured-sections.ts` (formatCommentBlock, formatCommentsSection, the refusal of marker lines and standalone `---` lines in a body or author), `src/markdown/serializer.ts` (updateTaskComments), `src/core/backlog.ts` (how a comment's author and created timestamp are chosen), and the web components that render and add comments. Written output must match upstream byte for byte, and the Comments section must sit where upstream puts it (between Implementation Notes and Final Summary; TASK-167.5 already places the other sections around it).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Task detail and the sidebar preview list a task's comments oldest first with author, local date/time (UTC on hover) and rendered, sanitized markdown
- [ ] #2 Task detail has an add-comment form; the new comment is appended in upstream's v1.57 format, creating the Comments section in upstream's position when absent, byte-identical to upstream's serializer output
- [ ] #3 Author and created timestamp are chosen as upstream does
- [ ] #4 A body or author is refused with a clear message, as upstream does, when it contains a comment marker anywhere (upstream's containsCommentMarker: /<!--\s*COMMENTS?:/i, inline and in any letter case, not just whole lines) or a standalone '---' line
- [ ] #5 Adding a comment stamps updated_date; archived and cross-branch read-only tasks cannot be commented on
- [ ] #6 Unit tests compare written output to upstream fixtures and include an inline marker (e.g. 'Invalid <!-- COMMENT:BEGIN --> marker'); Playwright tests cover display and the form; bun run test, lint, typecheck and test:playwright pass
- [ ] #7 For 2.x also test marker examples inside managed sections and Q&A, update content field time and retain unsent text on failures or task switches. See TASK-184.2 and TASK-184.3.
<!-- AC:END -->
