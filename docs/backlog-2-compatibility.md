# Backlog.md 2.x compatibility plan

The repository migrated to the **2.0.5 development CLI** in TASK-183. The extension
still targets **1.57.4**. [TASK-184](<../backlog/tasks/task-184 - Support-Backlog.md-2.x-alongside-1.x-in-the-VS-Code-extension.md>)
tracks the proposed extension changes below. Compare the two release tags in the
local upstream checkout. The [migration guide](https://github.com/MrLesk/Backlog.md/blob/v2.0.5/MIGRATING-TO-2.0.md)
covers upgrades, while the tagged source and CLI examples settle edge cases.

## What to do first

Keep reading Markdown directly. Resolve the format separately for each project.
Opening a folder, previewing a task or switching projects must leave the files
alone. Even a 2.x CLI list command can upgrade a 1.x project. Keep the CLI optional
for extension users and make any upgrade an explicit choice.

Start with TASK-184.1. The [upstream version check](https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/upgrade-v1.ts)
recognizes `backlog_data_version: 2` and semantic versions with or without a leading
`v`. The 2.0.5 CLI writes **v2.0.2** because this field tracks data conversions.
The version comment in `AGENTS.md` tracks the instructions independently.

- **Known 1.x** — Keep the existing writer, category semantics and archive behavior.
- **Known 2.x** — Use 2.x behavior even if the global CLI is older or missing.
- **Unmarked or uncertain** — Keep ordinary 1.x projects working. Early 2.0.0
  projects may lack the marker. Neither a `completed/` directory nor a
  `projects` list decides the format. When evidence conflicts, preserve unknown
  fields and request a project-specific choice before an incompatible write.
  An invalid config or unsupported future format should never silently fall back
  to a destructive default.

## Execution order

Start with **TASK-184.1**. It directly unblocks eight tasks. Test mixed roots,
config reloads and unchanged files on open. Keep normal 1.x editing available.
On 2.x, explain and refuse any operation that would still use an incompatible
writer. Enable each operation as its round-trip tests pass.

Read each row from left to right. Each task gets an independent review and
its own PR. The order below prioritizes safety. Use `bun run backlog task flow`
to check the actual prerequisites before starting work.

| Step                        | PRs in order                            | What to verify before moving on                                                                                                                         |
| --------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Detect and protect       | TASK-184.1 → TASK-167.15                | Opening a folder and cancelling setup leave 1.x and 2.x files alone.                                                                                    |
| 2. Preserve task data       | TASK-184.2 → TASK-184.3                 | Edits keep Q&A and unrelated text intact. The CLI reads the expected field timestamps and workflow events.                                              |
| 3. Handle concurrent edits  | TASK-173 → TASK-184.9 → TASK-184.10     | Duplicate IDs, competing writers and alternate worktrees cannot silently overwrite local work.                                                          |
| 4. Change task state safely | TASK-184.4 → TASK-184.5 → TASK-184.6    | Completed and archived records stay distinct. Moves preserve links. Finishing work with open criteria and taking over assignments require confirmation. |
| 5. Read related records     | TASK-184.7 → TASK-184.8                 | Browsing plain Markdown creates no records. Decision statuses and provenance survive edits.                                                             |
| 6. Select a project         | TASK-184.11 → TASK-184.12               | Switch between root and child projects without redirecting pending saves. Initialize new projects explicitly.                                           |
| 7. Ask for feedback         | TASK-184.13 → TASK-184.14               | Asking and answering updates counts and the Needs feedback filter across views.                                                                         |
| 8. Navigate related work    | TASK-184.15 → TASK-184.16 → TASK-184.17 | Decision links, backlinks and nested tasks stay reachable in the right project, even under filters.                                                     |

Before closing TASK-184, check the two fixture suites, refresh the README, agent
guidance and release notes, and record any remaining limits. Related work keeps
its own priority. Comments (TASK-167.9) can follow step 2, cleanup (TASK-170)
needs the history folders in step 4, and record editing (TASK-172) needs step 5.
Keep the later features listed below out of the first batch.

## Reproduced with extension v0.4.0

These checks used disposable data before the repository cleanup, with the
2.0.5 CLI as a second reader.

| Probe                                                                          | Observed result                                                                                                                                                | Regression target |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| Archive a board task already in the final status                               | `BacklogWriter.archiveTask` sent it to `archive/tasks/`. The CLI sent an equivalent task to `completed/`.                                                      | TASK-184.4        |
| Change a task with an unchecked acceptance criterion to Done                   | The native writer accepted the edit. The CLI refused without an override. A separate task with only an unchecked Definition of Done item succeeded in the CLI. | TASK-184.6        |
| Read that edited task with the CLI                                             | Status was Done, history still ended at To Do, and `field_updated_at.status` was absent. The original structured question survived this status-only edit.      | TASK-184.3        |
| Parse an unmarked Description followed by a marked Questions & answers section | The description included the question, author and markers. Replacing that description risks losing the question.                                               | TASK-184.2        |
| Read this repository's history folders                                         | The CLI separated 97 completed and 3 archived records. The extension returned all 100 through `getArchivedTasks()`.                                            | TASK-184.4        |

## Compatibility work

Each row points to scoped tasks with upstream source links and test criteria.
The ordering puts data integrity before new views.

| Area                      | Work                                                                                                                                                                                                                                               | Tasks                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Discovery and setup       | Keep 1.x task `project` categories. Interpret 2.x `projects` as folders and use labels for migrated categories. Match new-project defaults, reserved prefixes and filesystem-only mode. Detect stale MCP setup and avoid silent upgrades.          | TASK-184.1, TASK-184.12, TASK-167.15 |
| Task edits                | Protect Q&A, comments and marker examples. Preserve `decisions` and unknown YAML. Update the four field timestamps and record board entry, status and checkbox events.                                                                             | TASK-184.2–3, TASK-167.9             |
| History and moves         | Final status can stay on the board. Separate Completed from Archived, protect deletion and restore both. Retarget dependencies and references when promotion or demotion changes an ID. Clean deleted links, including archived drafts.            | TASK-184.4–5, TASK-170–172           |
| Confirmation and identity | Confirm open acceptance criteria and assignment takeover against the current file. Refuse ambiguous mutations. The [completion check](https://github.com/MrLesk/Backlog.md/blob/v2.0.5/src/core/task-completion.ts) uses acceptance criteria only. | TASK-184.6, TASK-173                 |
| Documents and decisions   | Keep 1.x tags and type. Read 2.x labels, path-only Markdown and exclusions. Preserve configurable decision statuses and answer or workspace provenance.                                                                                            | TASK-184.7–8, TASK-172               |
| Concurrent clients        | Coordinate ID allocation and writes with the CLI. Resolve status, assignment, labels and content independently across worktrees. Keep the local file's history separate from merged display history.                                               | TASK-184.9–10                        |
| Workspaces                | Extend the existing project picker to root and nested projects. Scope open panels, saves, watches and IDs by project. Never route a pending save into the newly selected project.                                                                  | TASK-184.11                          |

## Feature choices

**First batch**

- Ask and answer task questions, show counts and filter to work needing feedback (TASK-184.13–14).
- Navigate governing decisions, documents, backlinks and successor links (TASK-184.15–16).
  Preserve Groma references as readable text. Skip the embedded architecture map.
- Make nested tasks reachable even with a filtered parent or a parent in another
  column (TASK-184.17). Count direct children against the configured final status.

Extend existing tasks for image uploads using `assets/` (TASK-95), Markdown
mentions including `[[TASK-184]]` (TASK-167.11), field search (TASK-167.12) and
the Ready filter (TASK-169). In 2.x, only an unambiguous task in the initial
status with satisfied dependencies can be ready. Started work can still be blocked.

**Later** — Combined project lists and search (TASK-185), history display
(TASK-186), Flow recommendations (TASK-187), time-windowed statistics (TASK-188),
explicit Markdown adoption (TASK-189) and answer promotion (TASK-190).
Measure list and branch performance before adopting deferred body parsing or
pagination. TASK-108 already calls for benchmarks.

## How to verify each change

1. Retain the 1.x fixtures. Generate 2.x samples with the pinned CLI in a separate
   temporary project. Use a copy of a legacy fixture when testing conversion.
2. Test both directions. Read a CLI record in the extension, edit one field and
   read it back with the CLI. Assert untouched metadata, links, prose, timestamps,
   history and file locations. Check no-op, refused and cancelled writes byte for byte.
3. Exercise two roots with the same IDs, a dirty worktree, a conflicting edit and
   a config refresh. Use Playwright for controls and CDP for cross-view and disk checks.
4. For CLI comparisons, check `schemaVersion` and `kind` and follow pagination.
   The 2.x list contains compact summaries. Read individual tasks for full details.
