---
id: TASK-167.12
title: 'Support field search tokens like status:, priority: and label:'
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
updated_date: '2026-12-22T14:09:57Z'
field_updated_at:
  content: '2026-12-22T14:09:57.245Z'
labels: []
dependencies:
  - TASK-167.4
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.45.0
  - https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/search-filters.ts
  - >-
    https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/web/utils/search-command-query.ts
parent_task_id: TASK-167
priority: medium
type: feature
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. Upstream v1.45 (d0968f01) lets web search take field tokens alongside free text, such as `status:`, `priority:`, `label:`, `assignee:`, `type:` and `modifiedFile:` / `modifiedFiles:` (v1.57.4 `src/web/utils/search-command-query.ts`; there is no `file:` token, and an unknown token is free text). The extension's search box matches free text against ID, title and description only.

Research upstream first (AGENTS.md behavior alignment policy): `git show v1.57.4:src/web/utils/search-command-query.ts` and `src/core/search-service.ts` for the full token list, grammar (quoting, repeated tokens, negation if any, unknown tokens) and matching rules. Port the parser as a pure module with unit tests. Priority values come from config priorities (TASK-167.4).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The search box accepts upstream's field tokens with upstream's grammar and matching rules, combined with free text
- [ ] #2 Tokens work in the list view and, once TASK-167.6 (Kanban filters) has shipped, on the Kanban board
- [ ] #3 Unknown or malformed tokens behave as upstream does (e.g. file:x is free text, not a modified-file filter)
- [ ] #4 The token parser is a pure module covered by unit tests ported from upstream's behavior, including unknown tokens; Playwright tests cover typing tokens; bun run test, lint, typecheck and test:playwright pass
- [ ] #5 Check 2.x query semantics against the shared list and search rules, including typed versus interactive label filters. Combine them with Needs feedback (TASK-184.14) without reintroducing the 1.x project category.
<!-- AC:END -->
