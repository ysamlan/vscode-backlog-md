---
id: TASK-167.1
title: >-
  Stop corrupting or losing data when writing files current upstream Backlog.md
  reads
status: Done
assignee:
  - '@claude'
created_date: '2026-12-13T00:48:00Z'
updated_date: '2026-12-13T02:59:00Z'
labels: []
dependencies: []
references:
  - https://github.com/MrLesk/Backlog.md/releases/tag/v1.57.4
documentation:
  - AGENTS.md
modified_files:
  - src/core/BacklogWriter.ts
  - src/core/BacklogParser.ts
  - src/core/dependencyReadiness.ts
  - src/core/initBacklog.ts
  - src/core/types.ts
  - src/providers/TasksController.ts
  - src/providers/TaskDetailProvider.ts
  - src/webview/components/task-detail/TaskDetail.svelte
  - src/webview/components/task-detail/ActionButtons.svelte
  - src/test/unit/upstreamDataIntegrity.test.ts
  - e2e/task-detail.spec.ts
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
- [x] #1 Creating a task or subtask never reuses an ID held by a file in tasks/, archive/tasks/, or completed/, covered by unit tests for each folder
- [x] #2 Creating a doc or decision never reuses an ID held by an archived doc or decision
- [x] #3 With default_assignee set as a list in config.yml, new tasks get a flat assignee list; with it set as a single string, behavior is unchanged; both covered by tests
- [x] #4 Archiving a task leaves other tasks' dependencies and references to it intact, matching upstream v1.57.4
- [x] #5 Archiving a draft moves it to archive/drafts/, and archived drafts are loaded wherever the extension shows archived items
- [x] #6 Demoting or deleting a task removes other tasks' dependency links to it, matching upstream v1.57.4
- [x] #7 The extension no longer writes tasks to completed/ or creates completed/ on init; existing completed/ files still display as archived
- [x] #8 Archived tasks are treated as read-only in the UI
- [x] #9 A dependency on an archived task counts as satisfied only when that task is in the final status
- [x] #10 Unit tests cover each behavior above; bun run test, lint, and typecheck pass; Playwright/CDP tests added or updated where the archive UI changes
- [x] #11 Only archived tasks can be permanently deleted, matching upstream v1.57.4: the Delete action is removed from active tasks and the writer refuses to delete a task on the board
- [x] #12 Archived drafts (archive/drafts/ or legacy archive/tasks/) reserve their DRAFT ID, and IDs claimed in frontmatter are reserved alongside filename IDs for tasks, docs and decisions
- [x] #13 Parent checks and vacated-ID link cleanup compare IDs canonically (case-insensitive, leading zeros ignored), and so does the dependency readiness lookup
- [x] #14 Demote checks that every dependent record can be rewritten before it moves anything, and strips the demoted draft's links to its own old ID
- [x] #15 Rewrites never drop frontmatter they cannot parse, and bare @-values are preprocessed the same way the parser does
- [x] #16 default_assignee applies to new drafts, so the New Task (create, then promote) flow picks it up
- [x] #17 Legacy DRAFT- records in archive/tasks/ restore to drafts/
- [x] #18 Second Codex round: frontmatter IDs are read as YAML (comments allowed); a dependent body starting with a --- rule survives rewrites; valid YAML is not reinterpreted by @-preprocessing; draft IDs are allocated after async work and never replace a file; IDs compare as strings (no number coercion) and a bare number takes the other ID's prefix for parents and dependencies, but not for free-text references
- [x] #19 Finished or archived tasks are never shown as blocked; the Create Task panel never deletes a draft that was archived; archived drafts and completed/ tasks are linkable in the Markdown editor
- [x] #20 Third Codex round: bare dependency and parent IDs resolve in the holder's namespace; vacated-link cleanup recomputes from each file's current contents and leaves structured and unrelated entries as written; a numeric self-dependency is removed on demote; promote refuses unparseable drafts before moving; restore and delete refuse an ID that two archived files claim; with no statuses configured, Done is final (upstream defaults)
- [x] #21 Fourth Codex round: restore/delete refuse an ID that any other file claims (same folder, other archive folder, or the board); demote/delete check dependent files are writable before moving anything; scalar link values are cleaned like lists; invalid-YAML recovery quotes only bare @ tokens; a dependency two archived records claim is unresolved; getTask finds a task by any spelling of its ID
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Real-filesystem unit tests per AC (src/test/unit/upstreamDataIntegrity.test.ts), written first and confirmed failing.
2. Writer: ID allocation scans tasks/, archive/tasks/, completed/ (tasks + subtasks) and archive/docs, archive/decisions; default_assignee list flattening; archive keeps links and routes drafts to archive/drafts; completeTask removed; demote/delete remove vacated-ID links across active, archived, and draft records; delete refuses parents of subtasks; archived tasks refused by updateTask/toggleChecklistItem/promote/demote.
3. Parser: completed/ and archive/drafts/ read as archived (folder 'archive').
4. Shared dependencyReadiness helper (final status = last configured status, case-insensitive) used by TasksController and TaskDetailProvider.
5. UI: task detail locks editing for archived tasks (restore/delete remain); drafts get an Archive Draft action.
6. AGENTS.md business rules updated.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Upstream reference: v1.57.4 (src/core/backlog.ts archiveTask/deleteTask/demoteTask/collectVacatedIdCleanup, src/utils/readiness.ts, src/constants ARCHIVED_TASK_DIRECTORIES).

Deliberate divergences / judgment calls:
- Vacated-ID cleanup also cleans archived drafts (archive/drafts/), which upstream skips. Harmless and keeps restored drafts from pointing at a reused ID.
- Draft "Discard" (permanent delete) is kept; "Archive Draft" was added alongside it, matching upstream web UI's draft archive.
- Draft IDs still only scan drafts/, matching upstream listOccupiedDraftIds.
- Sibling git worktree ID scanning (upstream) is not implemented; cross-branch IDs are still passed in by callers.
- Moves now refuse to overwrite an existing destination file (upstream moveWithoutReplacing).

User decision (2026-12-12): match upstream on delete. Only archived tasks can be permanently deleted; the Delete button is gone from active tasks and the writer refuses board deletes.

Removed: BacklogWriter.completeTask and the unused 'completeTask' webview message (no webview sent it).

Local Codex review follow-ups: fixed 8 of its 9 findings (see the added ACs). Declined: the finding that a stored status matching a configured name gets normalized (for example 'Completed' parsed as 'Done' by parseStatus). That normalization predates this branch, it affects the board as well as readiness, and it belongs with the format work in TASK-167.2. Also declined: flagging active/archived ID collisions as unresolved. The canonical lookup still prefers the active record.

Second local Codex review: 9 findings, all fixed except one part of the precision finding. Canonical ID comparison now strips leading zeros as strings, but the allocator still increments with Number. A task number above 2^53 is not a realistic backlog, so that part was declined. The readiness lookup is now one shared createDependencyLookup used by both providers.

Third local Codex review: 7 findings, all addressed. For duplicate archived IDs (one in completed/ and one in archive/tasks/), restore and delete now refuse and point to upstream's doctor --fix; carrying the selected file's identity through the UI was left out of scope. Checks: unit 986, Playwright 288, CDP 12, lint, typecheck and format all pass.

Fourth local Codex review: 6 findings, all fixed. The writability preflight (fs.accessSync W_OK) narrows the partial-demote window but does not remove it entirely; a write can still fail mid-cleanup, for example when the disk is full. A full transactional rollback was judged out of proportion for this change. Checks: unit 992, Playwright 288, CDP 12, lint, typecheck and format all pass.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Brought the extension's writes in line with upstream Backlog.md v1.57.4 so files it writes are not treated as corrupt by the upstream CLI/MCP/web UI, and no longer deletes data upstream keeps.

- Task/subtask IDs skip IDs in archive/tasks/ and legacy completed/; doc/decision IDs skip archive/docs/ and archive/decisions/.
- default_assignee lists produce a flat assignee list.
- Archive keeps other tasks' links; drafts archive to archive/drafts/; "Complete" (completed/ writes) removed; init no longer creates completed/; completed/ and archive/drafts/ files read as archived.
- Demote and delete remove links to the vacated ID from active, archived, and draft records; only archived tasks can be deleted (user decision to match upstream), and delete refuses tasks named as a parent.
- Archived tasks are read-only (writer refuses edits; task detail locks fields, keeps Restore/Delete).
- Archived dependencies satisfy only in the final status (shared dependencyReadiness helper).

Tests: new real-fs suite upstreamDataIntegrity.test.ts, provider tests for archived readiness, Playwright tests for archived lock, Archive Draft, and no Delete on active tasks. bun run test (958), lint, typecheck, format:check, Playwright (287), CDP (12) pass.

Codex review follow-ups: archived draft IDs and frontmatter-claimed IDs are now reserved (this supersedes the earlier note that draft IDs scan drafts/ only); IDs are compared canonically; demote checks every dependent can be rewritten before moving anything and clears its own self-links; rewrites refuse unparseable frontmatter rather than dropping it; new drafts get default_assignee; legacy archived drafts restore to drafts/. Final checks: bun run test (970), lint, typecheck, format:check, Playwright (288), CDP (12) all pass.

Second Codex round fixed: YAML-based frontmatter ID reservation; gray-matter given the body as content so a leading --- rule is not parsed as frontmatter; valid YAML parsed before falling back to @-preprocessing; draft ID allocation after async work, written with the wx flag; upstream-style ID equality (string zero-stripping, bare numbers for parents and dependencies only); finished and archived tasks never blocked; the create panel does not delete archived drafts; the link provider covers archived drafts. Checks: unit 980, Playwright 288, CDP 12, lint, typecheck and format all pass.
<!-- SECTION:FINAL_SUMMARY:END -->
