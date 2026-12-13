---
id: TASK-167.1
title: >-
  Stop corrupting or losing data when writing files current upstream Backlog.md
  reads
status: To Do
assignee: []
created_date: '2026-12-13T00:48:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.57.4
documentation:
  - AGENTS.md
parent_task_id: TASK-167
priority: high
type: bug
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Several upstream rule changes since v1.44.0 mean the extension now writes data that current Backlog.md (v1.57.4) treats as corrupt, or deletes data upstream deliberately keeps. Users who mix the extension with the upstream CLI, MCP server, or web UI hit these directly.

- **Duplicate task IDs.** Since v1.54.0 (bea1d1f8, BACK-719; also c6c364f2 in v1.48), upstream reserves the IDs of archived tasks forever. It scans `tasks/`, `archive/tasks/`, the legacy `completed/` folder, and sibling git worktrees. The extension's next-ID logic for tasks and subtasks only reads `tasks/`, so it can reuse an archived ID. Since v1.48 (BACK-516), upstream fails closed on duplicate IDs: CLI and MCP commands on that ID are refused until `backlog doctor --fix` renumbers one of them. Archived docs and decisions reserve their IDs the same way (`archive/docs/`, `archive/decisions/`; v1.54.0 d9a921d9, efc136ba).
- **Nested assignee array.** Since v1.50.0 (84ea3fac, BACK-583), config `default_assignee` may be a list, and upstream's `config set` writes it as one. The extension wraps that value in another array when creating tasks, which writes `assignee:\n  - - '@alice'`.
- **Archive semantics.** In v1.54.0 (bea1d1f8, 1f27426b, 987e8213) upstream removed "Complete": archive is now the only way off the board, and `backlog init` no longer creates `completed/`. Existing `completed/` files are read as archived, and `doctor --fix` migrates them.
  - Archiving now keeps the dependencies and references that other tasks hold to the archived task. The extension still strips them, which loses data.
  - A dependency on an archived task counts as satisfied only if that task is in the final status. Archived tasks are read-only.
  - Upstream strips dependency links when a task is demoted or deleted instead.
  - Since v1.56.0 (26e532a9, BACK-803), drafts archive to `archive/drafts/`. Upstream also reads that folder.

The upstream review that found these is summarized in the parent task. Compare against the `v1.57.4` tag in a local upstream checkout (see AGENTS.md "Upstream Backlog.md Reference" for where it lives).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Creating a task or subtask never reuses an ID held by a file in tasks/, archive/tasks/, or completed/, covered by unit tests for each folder
- [ ] #2 Creating a doc or decision never reuses an ID held by an archived doc or decision
- [ ] #3 With default_assignee set as a list in config.yml, new tasks get a flat assignee list; with it set as a single string, behavior is unchanged; both covered by tests
- [ ] #4 Archiving a task leaves other tasks' dependencies and references to it intact, matching upstream v1.57.4
- [ ] #5 Archiving a draft moves it to archive/drafts/, and archived drafts are loaded wherever the extension shows archived items
- [ ] #6 Demoting or deleting a task removes other tasks' dependency links to it, matching upstream v1.57.4
- [ ] #7 The extension no longer writes tasks to completed/ or creates completed/ on init; existing completed/ files still display as archived
- [ ] #8 Archived tasks are treated as read-only in the UI
- [ ] #9 A dependency on an archived task counts as satisfied only when that task is in the final status
- [ ] #10 Unit tests cover each behavior above; bun run test, lint, and typecheck pass; Playwright/CDP tests added or updated where the archive UI changes
<!-- AC:END -->
