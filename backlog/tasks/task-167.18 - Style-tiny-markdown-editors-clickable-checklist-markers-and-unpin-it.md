---
id: TASK-167.18
title: Style tiny-markdown-editor's clickable checklist markers and unpin it
status: To Do
assignee: []
created_date: '2026-12-13T15:56:00Z'
labels: []
dependencies: []
references:
  - TASK-165
parent_task_id: TASK-167
priority: low
type: chore
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Adopted in TASK-167.3. TASK-165 pinned tiny-markdown-editor at exactly 0.2.28 because 0.2.35 makes `[ ]` markers clickable with no styling in our editor, so a stray click silently toggled a checkbox and saved. A Playwright regression test guards the pin. The upside of unpinning is staying current with the editor; the risk is regressions in description/plan/notes editing.

Not an upstream feature: upstream's web UI uses a different editor. Decide whether clickable markers should be styled as real checkboxes (clearly interactive, toggling intentionally) or have clicks disabled, then upgrade with `bun add tiny-markdown-editor@latest`.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 tiny-markdown-editor is upgraded to the latest release and no longer pinned to an exact version
- [ ] #2 Checklist markers in the editor are either styled as visible, clearly interactive checkboxes whose toggles save intentionally, or are not clickable; the choice is recorded in the task notes
- [ ] #3 The TASK-165 Playwright regression test is updated to assert the chosen behavior
- [ ] #4 Description, plan and notes editing still pass their existing Playwright tests; bun run test, lint, typecheck and test:playwright pass
<!-- AC:END -->
