# Backlog.md 1.x and 2.x compatibility

The extension reads and edits Markdown directly. The tested releases are **1.57.4**
and **2.0.5**. The repository itself uses a pinned 2.0.5 development CLI
([#52](https://github.com/ysamlan/vscode-backlog-md/pull/52)). That pin has no effect on the data format used by an extension user.

[User upgrade steps](../README.md#upgrading-a-1x-project-by-choice) · [Upstream migration guide](https://github.com/MrLesk/Backlog.md/blob/v2.0.5/MIGRATING-TO-2.0.md) · [TASK-184](<../backlog/tasks/task-184 - Support-Backlog.md-2.x-alongside-1.x-in-the-VS-Code-extension.md>)

## Detect the format per project

Opening a folder, previewing a task and switching projects leave project files
alone. A 2.x CLI can upgrade a 1.x project on its first `task list`, so discovery
uses [ProjectFormat](../src/core/projectFormat.ts). The explicit agent setup
command prefers a project CLI, shows the path and effects of `init` and asks
before running it. A session choice alone cannot authorize an upgrade.

- **2.x** — The [upstream data marker](https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/upgrade-v1.ts)
  is `backlog_data_version: 2` or a 2.x semantic version with or without a leading
  `v`. CLI 2.0.5 records the last data conversion as **v2.0.2**. The version
  comment in `AGENTS.md` tracks instructions independently.
- **Unmarked** — Ordinary 1.x backlogs retain 1.x behavior. Early 2.0.0 files
  can be indistinguishable from 1.x. A `completed/` folder, `filesystem_only`
  or a list of category names alone cannot tell them apart.
- **Ambiguous** — New fields, marked questions or directory-like project entries
  without a data marker can trigger a format prompt on edit. Confirm the correct
  version for this project and retry. Cancelling leaves the file alone. A config
  change clears the choice.
- **Invalid or unsupported** — The extension blocks edits. Inspect the configuration
  and version before proceeding. Never add a version marker by hand to bypass a check.

## Behavior and limits

| Area         | 1.x                                                            | 2.x                                                                                                                              |
| ------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Projects     | Task categories within a backlog                               | Configured project folders. Upgrading converts legacy categories to labels.                                                      |
| Task history | Archived includes legacy `completed/` records                  | Archive routes tasks in the last status to Completed and other tasks to Archived. Changing status alone keeps work on the board. |
| Draft moves  | Demotion clears references and dependencies to the old task ID | Promotion and demotion allocate new IDs and retarget matching local links. Deletion clears links to the vacated ID.              |
| Git          | Existing task resolution strategy                              | Resolve status, assignee, labels and content separately. Filesystem-only projects skip Git.                                      |
| Documents    | Managed documents with type and tags                           | Labels and path-based Markdown. Browsing creates no ID.                                                                          |
| Decisions    | Legacy status and section rules                                | Configured statuses, governing decisions, source questions, predecessors and replacements.                                       |

- **Project scope.** Use **Backlog: Select Active Backlog** for one project at a
  time. Child discovery requires a trusted workspace and stays inside its workspace
  folder. The picker skips invalid, cyclic or conflicting entries and limits nesting
  to 16 levels. Pending edits stay with the project that owns them.
- **Saving.** 2.x records use locks and revision checks. The extension records
  local workflow changes and keeps foreign content read-only. A multi-file move
  or reorder can stop partway through an I/O failure. Review changed files before
  retrying. Confirmation for unfinished work checks acceptance criteria only.
- **Milestones.** The extension can create milestone records in 1.x only. Use the
  project CLI to create, rename or remove 2.x milestones. Existing milestones remain
  available for task assignment and grouping.
- **Feedback.** Needs feedback counts tasks. A task’s badge counts open questions.
  Clear the filter to drag. A nested card changes status or order within its sibling
  group, keeping its parent and milestone. In milestone mode, cross-milestone drops
  are refused. A child in a different column from its parent stays visible.
- **Related records.** Backlinks use active working-copy tasks, documents and
  decisions. They exclude archived tasks and skip code, Markdown links and URLs
  when scanning prose. Cross-project links and differing worktree content can open
  the verified Markdown file. Missing or ambiguous targets stay unresolved. Groma
  references remain readable as text. There is no embedded architecture map.

## Implementation and review

The [execution plan](https://github.com/ysamlan/vscode-backlog-md/pull/53) split
the work into independently reviewed PRs. The table follows dependency order and
includes the two existing tasks used by the first batch.

| Task        | PR                                                          | Coverage                                                                   |
| ----------- | ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| TASK-184.1  | [#54](https://github.com/ysamlan/vscode-backlog-md/pull/54) | Detect each project’s data format and protect incompatible writes.         |
| TASK-167.15 | [#55](https://github.com/ysamlan/vscode-backlog-md/pull/55) | Show the CLI path, version and upgrade warning before running agent setup. |
| TASK-184.2  | [#56](https://github.com/ysamlan/vscode-backlog-md/pull/56) | Keep Q&A and comments separate from neighboring editable sections.         |
| TASK-184.3  | [#57](https://github.com/ysamlan/vscode-backlog-md/pull/57) | Record field timestamps and workflow events on meaningful changes.         |
| TASK-173    | [#58](https://github.com/ysamlan/vscode-backlog-md/pull/58) | Warn about duplicate IDs and refuse ambiguous mutations.                   |
| TASK-184.9  | [#59](https://github.com/ysamlan/vscode-backlog-md/pull/59) | Coordinate locks and reserve IDs across checkouts.                         |
| TASK-184.10 | [#60](https://github.com/ysamlan/vscode-backlog-md/pull/60) | Resolve per-field evidence across branches and linked worktrees.           |
| TASK-184.4  | [#61](https://github.com/ysamlan/vscode-backlog-md/pull/61) | Separate Completed and Archived. Protect restoration and deletion.         |
| TASK-184.5  | [#62](https://github.com/ysamlan/vscode-backlog-md/pull/62) | Retarget links on draft moves and remove vacated links on deletion.        |
| TASK-184.6  | [#64](https://github.com/ysamlan/vscode-backlog-md/pull/64) | Confirm incomplete acceptance criteria and assignment takeovers.           |
| TASK-184.7  | [#65](https://github.com/ysamlan/vscode-backlog-md/pull/65) | Browse ordinary Markdown by path and preserve document metadata.           |
| TASK-184.8  | [#68](https://github.com/ysamlan/vscode-backlog-md/pull/68) | Honor decision statuses and preserve source and replacement links.         |
| TASK-184.11 | [#69](https://github.com/ysamlan/vscode-backlog-md/pull/69) | Switch between the workspace root and trusted child projects.              |
| TASK-184.12 | [#70](https://github.com/ysamlan/vscode-backlog-md/pull/70) | Initialize a fresh project explicitly with or without Git.                 |
| TASK-184.13 | [#71](https://github.com/ysamlan/vscode-backlog-md/pull/71) | Ask and answer numbered task questions.                                    |
| TASK-184.14 | [#72](https://github.com/ysamlan/vscode-backlog-md/pull/72) | Filter by Needs feedback and open the newest unanswered question.          |
| TASK-184.15 | [#73](https://github.com/ysamlan/vscode-backlog-md/pull/73) | Link governing decisions and follow project-qualified references.          |
| TASK-184.16 | [#74](https://github.com/ysamlan/vscode-backlog-md/pull/74) | Show backlinks, source answers and decision lineage.                       |
| TASK-184.17 | [#75](https://github.com/ysamlan/vscode-backlog-md/pull/75) | Expand nested tasks and preserve parent links through moves.               |

## Original problems reproduced with extension v0.4.0

These checks used disposable data before the repository cleanup, with the
2.0.5 CLI as a second reader.

| Probe                                                                          | Observed result                                                                                                                                                | Regression target |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| Archive a board task already in the final status                               | `BacklogWriter.archiveTask` sent it to `archive/tasks/`. The CLI sent an equivalent task to `completed/`.                                                      | TASK-184.4        |
| Change a task with an unchecked acceptance criterion to Done                   | The native writer accepted the edit. The CLI refused without an override. A separate task with only an unchecked Definition of Done item succeeded in the CLI. | TASK-184.6        |
| Read that edited task with the CLI                                             | Status was Done, history still ended at To Do, and `field_updated_at.status` was absent. The original structured question survived this status-only edit.      | TASK-184.3        |
| Parse an unmarked Description followed by a marked Questions & answers section | The description included the question, author and markers. Replacing that description risks losing the question.                                               | TASK-184.2        |
| Read this repository's history folders                                         | The CLI separated 97 completed and 3 archived records. The extension returned all 100 through `getArchivedTasks()`.                                            | TASK-184.4        |

## Follow-ups

- **Project views and reporting** — Combined project lists and search (TASK-185),
  workflow history display (TASK-186), Flow recommendations (TASK-187) and
  time-windowed statistics (TASK-188) follow the single-project workflow.
  Measure branch and list performance (TASK-108) before adding pagination.
- **Explicit record creation** — Adopting plain Markdown (TASK-189) and promoting
  an answer to a decision (TASK-190) need deliberate user actions. Reading records
  and answering questions must remain free of those side effects.
- **Existing work** — Separate tasks cover image uploads to `assets/` (TASK-95),
  adding comments (TASK-167.9), rendered task mentions (TASK-167.11), field
  search (TASK-167.12), the dependency graph and Ready filter (TASK-169),
  bulk cleanup (TASK-170), milestone changes (TASK-171) and record editing
  and archiving (TASK-172). These go beyond keeping existing records safe to edit.
- **1.x support** — [TASK-192](https://github.com/ysamlan/vscode-backlog-md/pull/66)
  schedules a review for **March 22, 2027**. Both versions remain supported.
  Check the rollout and announce any release boundary in advance. After an approved
  retirement, detect legacy projects, skip parsing and editing their records and
  show upgrade guidance. Keep ambiguous formats separate and 2.x projects usable.

## How to verify each change

1. Retain the 1.x fixtures. Generate 2.x samples with the pinned CLI in a separate
   temporary project. Use a copy of a legacy fixture when testing conversion.
   Clear `BACKLOG_CWD` and Git directory overrides so the CLI cannot act on
   another project. See the isolated environment in [modernInit.test.ts](../src/test/unit/modernInit.test.ts).
2. Test both directions. Read a CLI record in the extension, edit one field and
   read it back with the CLI. Assert untouched metadata, links, prose, timestamps,
   history and file locations. Check no-op, refused and cancelled writes byte for byte.
3. Exercise two roots with the same IDs, a dirty worktree, a conflicting edit and
   a config refresh. Use Playwright for controls and CDP for cross-view and disk checks.
4. For CLI comparisons, check `schemaVersion` and `kind` and follow pagination.
   The 2.x list contains compact summaries. Read individual tasks for full details.
