For this repository, run `bun install --frozen-lockfile` and use **`bun run backlog`** for every
`backlog` command below and in the CLI guides. Start with `bun run backlog agent-instructions`.
This uses the project's pinned CLI even when a different version is on PATH.

<!-- BACKLOG.MD GUIDELINES START -->
<!-- backlog.md-instructions-version: 2.0.0 -->

## Backlog.md

This project uses Backlog.md for tasks (plans, acceptance criteria, Q&A), drafts, milestones, docs and project decisions.

- `backlog agent-instructions` — Start here for Backlog work.
- `backlog <command> --help` — Commands and options (record changes via CLI only).

<!-- BACKLOG.MD GUIDELINES END -->

## Task granularity

**Default: 1 PR = 1 task.** Mid-PR scope growth (reviewer feedback, edge cases, follow-on polish, small bugfixes) belongs in the task already in flight — re-open it via `bun run backlog task edit` if it's Done, append ACs for the new scope, keep shipping under the same ID. Larger scope changes might need a separate additional PR and task.

## Project: vscode-backlog-md

VS Code extension providing a beautiful UI for browsing and managing Backlog.md tasks.

### Development Workflow

**Test-Driven Development (TDD)**: Write tests BEFORE or alongside implementation, not after.

```
1. Create a task branch and mark the task as In Progress
2. Write failing tests for the new functionality
3. Implement the feature to make tests pass
4. Run ALL tests (`bun run test`) to verify nothing broke
5. Run lint and typecheck
6. Run an independent review agent and address findings
7. Rerun affected checks, then mark the task as Done
8. Commit with a message referencing the task ID
9. Push the branch and open or update the task's pull request
```

**Review every task** with a separate review agent before opening its PR. Include the
full diff against the intended base, including uncommitted and new files. Check
findings against the acceptance criteria, fix verified issues and get material
changes reviewed again. Report the review outcome and actual test results in the PR.

For an agreed sequence, continue to the next task after opening each PR. If a
prerequisite is still under review, branch from it and target that branch in the
dependent PR. Link the prerequisite. GitHub CI runs only against `main`, so run
`bun run ci` locally for each PR. After the prerequisite merges, check the diff
and base, retarget to `main` when ready and verify a fresh GitHub CI run on the
current head. Synchronize the branch if retargeting alone did not trigger CI.
Pause for decisions or blocking findings. Leave merging to the maintainer unless asked.

**When TDD doesn't apply**:

- UI-only changes (webview HTML/CSS) - document why in commit
- Pure refactoring with existing test coverage
- Configuration changes

**CRITICAL**: Always run `bun run test && bun run lint && bun run typecheck` before marking a task as Done. Never skip this step.

**CRITICAL**: Always mark backlog tasks as Done (via `bun run backlog task edit TASK-XX -s Done`) BEFORE committing work or telling the user the task is complete. Do not defer until after the commit or assume it's enough to just mention it in the commit message.

**Commit cadence**: Commit each completed task individually before starting the next — don't bundle separate tasks into one commit. A single task can span multiple commits when scope grows mid-branch (see "Task granularity").

**Commit message format**:

```
Short description of what was done

- Bullet points for details if needed
- Reference task ID

Completes TASK-XX.

Co-Authored-By: ${model}
```

(where ${model} is the contributing agent's model, like "Claude 4.5-Opus" or "OpenAI 5.3-Codex)

**Adding dependencies**: Always use `bun add` to add new packages rather than manually editing package.json. This ensures the latest version is installed and bun.lockb is updated correctly.

```bash
bun add <package>           # production dependency
bun add --dev <package>     # dev dependency
```

### Commands

- `bun run compile` - Build extension with esbuild
- `bun run compile:webview` - Build Svelte webview components
- `bun run watch` - Watch mode for development
- `bun run build` - Build CSS + webview + extension
- `bun run test` - Run unit tests (Vitest)
- `bun run test:playwright` - Run Playwright webview UI tests
- `bun run test:playwright:ui` - Open Playwright interactive UI mode
- `bun run test:e2e` - Run VS Code extension e2e tests
- `bun run test:cdp` - Run CDP cross-view integration tests (requires xvfb on headless Linux)
- `bun run lint` - ESLint check
- `bun run format` - Format with Prettier
- `bun run typecheck` - TypeScript type checking
- `bun run update:actions` - Update SHA-pinned GitHub Actions (actions-up, 7-day minimum age)
- `bun run update:skills` - Update vendored agent skills tracked in `skills-lock.json` (canonical copies in `.agents/skills/`, symlinked into `.claude/skills/`)

### Testing Strategy

**Four-tier approach:**

1. **Unit tests** (`bun run test`) - Vitest with vscode API mocking for core logic
2. **Webview UI tests** (`bun run test:playwright`) - Playwright for webview interactions
3. **Extension e2e tests** (`bun run test:e2e`) - vscode-extension-tester for extension activation
4. **CDP cross-view tests** (`bun run test:cdp`) - CDP-over-WebSocket for cross-view coordination in a real VS Code instance

**Webview testing pattern:**

- Webview HTML fixtures are served via Vite (`bun run webview:serve`)
- `acquireVsCodeApi()` is mocked to capture postMessage calls
- Tests verify UI interactions send correct messages to extension
- Test fixtures in `e2e/fixtures/` load compiled Svelte bundles

**When to use Playwright webview tests:**

Playwright tests (`bun run test:playwright`) are REQUIRED for:

- **Drag-and-drop interactions** - Unit tests cannot simulate HTML5 drag events
- **Multi-element user flows** - Clicking, hovering, keyboard navigation sequences
- **DOM-dependent behavior** - Where visual order, positioning, or layout affects logic
- **State transitions** - Verifying UI updates in response to interactions

Signs you need Playwright instead of (or in addition to) unit tests:

- The behavior involves `addEventListener` for user events
- You're testing "what message gets sent when user does X"
- The logic depends on DOM element order or coordinates
- You need to verify visual feedback (classes added, elements inserted)

**When to use CDP cross-view tests:**

CDP tests (`bun run test:cdp`) are for verifying **cross-view coordination** — interactions that span multiple webview panels in a real VS Code instance:

- Clicking a task in kanban updates the preview panel
- Status changes in one view propagate to other views and to disk
- Drag-and-drop in kanban writes updated status to the task file
- Active task highlighting across kanban and detail panels
- Regression tests for focus retention, debounce saves, and task-switch state resets

The test library lives in `src/test/cdp/lib/` and uses Chrome DevTools Protocol over WebSocket to drive VS Code and interact with webview iframe content. Tests run sequentially (one VS Code instance) with `vitest.cdp.config.mts`.

> **CDP/Electron gotchas:** See `docs/cdp-testing-notes.md` for hard-won insights — VS Code strips `--remote-debugging-pipe` (use `--remote-debugging-port` + raw WebSocket), the webview iframe target-discovery dance, dispatching events in the inner frame's JS context so Svelte handlers fire, and VS Code 1.109+ theme detection/switching quirks.

**Test fixture pattern:**

- HTML fixtures load compiled Svelte bundles from `dist/webview/`
- VS Code mock helpers in `e2e/fixtures/vscode-mock.ts`
- Use `data-testid` attributes for reliable selectors

### Testing the Extension Manually

1. Run `bun run build` to compile everything
2. Press **F5** to launch Extension Development Host
3. Open a folder containing a `backlog/` directory with task files
4. Click the **Backlog** icon in the activity bar to see views

Workspace activation covers task files or config in `backlog/` or `.backlog/`, plus a root `backlog.config.yml` for custom locations.

### Architecture

- `src/extension.ts` - Extension entry point
- `src/core/` - Business logic (parser, writer, file watcher, types, ordinalUtils)
- `src/language/` - Language providers for raw Markdown editing (completions, links, hover)
- `src/providers/` - Webview providers (load Svelte bundles, handle messages)
- `src/webview/` - Svelte 5 components
  - `components/` - UI components (dashboard, kanban, list, task-detail, shared)
  - `entries/` - Webview entry points (tasks.ts, dashboard.ts, task-detail.ts)
  - `stores/` - VS Code API bridge (vscode.svelte.ts)
  - `lib/` - Shared types
- `src/test/` - Unit and integration tests
- `e2e/` - Playwright webview E2E tests

### Language Providers (Editor Intelligence)

The `src/language/` providers support Markdown files under the active backlog’s
`tasks/`, `drafts/`, `completed/` and `archive/` directories. Switching projects
registers them again for the selected backlog.

- `documentSelector.ts` — `createBacklogDocumentSelector` scopes providers to the active path
- `frontmatterContext.ts` — Determines if a cursor position is inside YAML frontmatter and which field
- `BacklogCompletionProvider.ts` — Autocomplete for frontmatter fields and task ID references
- `BacklogDocumentLinkProvider.ts` — Clickable links for task ID references
- `BacklogHoverProvider.ts` — Hover tooltips showing task details

All providers use `BacklogParser` as their data source (already mtime-cached). Registered by `registerLanguageProviders` in `extension.ts`.

### UI Guidelines

**Icons**: Use Lucide icons (inline SVG copied from [lucide.dev](https://lucide.dev/)) instead of emojis in webviews. Example:

```html
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="14"
  height="14"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  ...
</svg>
```

### Upstream Backlog.md Reference

The extension supports **v1.57.4 and v2.0.5** through native file access. This repository’s
`backlog/` uses the pinned **2.0.5** CLI. Keep the 1.x fixtures intact. Only run the 2.x
CLI against disposable copies of old data because even `task list` can migrate files.
See the [compatibility guide](docs/backlog-2-compatibility.md) for the verification steps
and the [upgrade instructions](README.md#upgrading-a-1x-project-by-choice) for users.

Upstream source: **https://github.com/MrLesk/Backlog.md**.

> **Research workflow**: A local checkout lives at `/workspace/tmp/mrlesk-Backlog.md-src/`. Always use this for researching upstream functionality instead of fetching from GitHub. **Before accessing, check if the directory exists** — it may already be present locally but will be missing in cloud/CI environments with a clean checkout. If the directory is missing, clone it: `mkdir -p /workspace/tmp && git clone https://github.com/MrLesk/Backlog.md.git /workspace/tmp/mrlesk-Backlog.md-src`. Do not re-clone if already present. On machines without `/workspace` (e.g. macOS), use the gitignored `tmp/mrlesk-Backlog.md-src/` inside this repo instead. Release tags are not on upstream `main`, so compare against a tag (e.g. `git show v1.57.4:<path>`) rather than `main` when checking released behavior.

> **Behavior alignment policy**: When there is a functionality/behavior question ("how should this work?"), first research how upstream Backlog.md implements it in TUI/web UI and come prepared with that context before proposing changes or asking the user to choose. You may still ask the user for preference or approval, but default behavior should match upstream unless there is a clear, documented reason to diverge.

#### Backlog.md 2.x differences

- Resolve the format with `ProjectFormat` for each project. The 2.0.5 CLI writes
  `backlog_data_version: v2.0.2`. Keep CLI, instruction and data versions independent.
  Opening or switching backlogs must never invoke the CLI or rewrite project files.
- A 2.x `projects` entry identifies a folder. Keep IDs, pending saves, watchers and links
  scoped to the chosen project. Respect workspace trust and `filesystem_only`.
- Use the 2.x write paths with locks, revision checks and fresh ID allocation.
  Preserve `decisions`, Q&A and unknown metadata. Update `field_updated_at` for
  status, assignee, labels and content as applicable. Record workflow events locally.
  Never copy combined branch history or foreign content into a local save.
- Archive final-status tasks to `completed/` and other tasks to `archive/tasks/`.
  Preserve links on archive. Retarget exact references and dependencies on promotion
  and demotion. Confirm incomplete acceptance criteria, assignment takeovers and
  deletion of completed history.
- Derive hierarchy from `parent_task_id`. Keep 2.x document labels, path-only
  documents and configurable decision statuses intact. Reading a document or an
  answer must never create a record.
- Before changing compatibility behavior, compare the two release tags and test
  both formats, including refused writes and mixed workspaces.

#### Backlog.md 1.x reference

The detailed field, body, folder and operation rules below describe **v1.57.4**.
For 2.x use the differences above and the tagged v2.0.5 source.

#### Task YAML Frontmatter (1.x)

As written by upstream Backlog.md v1.57.4 (`src/markdown/serializer.ts`):

```yaml
---
id: TASK-1 # string, auto-generated, uppercase prefix
title: Example task # string, required
status: To Do # string, from config statuses
assignee:
  - '@alice' # string[], @-prefixed values are quoted
  - '@bob'
reporter: '@carol' # string (optional)
created_date: '2026-01-15T09:00:00Z' # quoted explicit UTC, to the second
updated_date: '2026-01-16T14:30:05Z' # same format (optional; not set on create)
due_date: '2026-02-01' # calendar day YYYY-MM-DD (optional, v1.51+)
labels:
  - feature # string[], block-style sequence
  - ui
milestone: v1.0 # string (optional)
dependencies:
  - TASK-2 # string[], task IDs
  - TASK-3
references:
  - https://example.com # string[] (optional, omitted when empty)
documentation:
  - docs/spec.md # string[] (optional, omitted when empty)
modified_files:
  - src/core/types.ts # string[] (optional, v1.45+), project-relative paths
parent_task_id: TASK-5 # string (optional, for subtasks)
subtasks:
  - TASK-5.1 # string[] (optional, dot notation)
  - TASK-5.2
priority: high # one of config priorities, lowercased (optional)
type: feature # string (optional, v1.48+), from config types
project: web # string (optional, v1.51+), from config projects
ordinal: 1500 # number (optional, for ordering)
onStatusChange: './scripts/notify.sh' # string (optional, per-task callback)
---
```

**Serialization field order**: id, title, status, assignee, reporter, created_date, updated_date, due_date, labels, milestone, dependencies, references, documentation, modified_files, parent_task_id, subtasks, priority, type, project, ordinal, onStatusChange. Fields upstream does not own keep their place after these. Documents use `id, title, type, created_date, updated_date, tags`; decisions use `id, title, date, status, updated_date, superseded_by`.

**YAML engine**: upstream patches gray-matter to dump with js-yaml 4 (`patches/gray-matter@4.0.3.patch`), which quotes fewer strings than gray-matter's bundled js-yaml 3 (a URL stays unquoted). `BacklogWriter` passes js-yaml 4 to `matter.stringify` so files round-trip byte-for-byte.

**Empty-value handling**: `assignee` and `dependencies` are always emitted — as `[]` when empty — because upstream keeps them as required structural fields. All other optional fields are omitted entirely when empty/undefined.

**Formatting rules:**

- Arrays: block-style sequence (one item per line, `  - value`). Emitted as `[]` only for `assignee`/`dependencies` when empty.
- Timestamps (`created_date`, `updated_date`, a decision's `date`): single-quoted explicit UTC to the second, `'YYYY-MM-DDTHH:mm:ssZ'` (v1.55+). Older values without a timezone (`'2026-01-15 09:00'`) mean UTC on every host, and every save rewrites them in the new form. Calendar dates (`'2026-01-15'`) stay dates.
- New tasks, drafts, subtasks and documents get `created_date` only; `updated_date` is added by the first real edit.
- `updated_date` changes only when the record changes: a reorder that only moves `ordinal`, or an edit that changes nothing, keeps it (v1.48+).
- `due_date` is a day with no time or timezone; upstream refuses invalid values. The extension's writer refuses them too, and its parser ignores an invalid stored value rather than hiding the task.
- Legacy date formats `DD-MM-YY`, `DD/MM/YY`, `DD.MM.YY` are read for display and left as written.
- Assignees with `@` prefix: auto-quoted (`'@alice'`).
- Priority: stored lowercased with whitespace collapsed (`Very High` → `very high`), whatever config `priorities` lists.
- Subtask IDs: dot notation `TASK-5.1`, `TASK-5.2`.

#### Body Sections

Task body uses markdown headers with HTML comment markers for machine-readable boundaries:

<!-- prettier-ignore-start -->
```markdown
## Description

<!-- SECTION:DESCRIPTION:BEGIN -->

Task description content.

<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria

<!-- AC:BEGIN -->

- [x] #1 First criterion (checked)
- [ ] #2 Second criterion (unchecked)
<!-- AC:END -->

## Definition of Done

<!-- DOD:BEGIN -->

- [ ] #1 Code reviewed
- [ ] #2 Tests pass
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->

1. Step one
2. Step two
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->

Found that X required Y approach.

<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
author: @alice
created: 2026-01-16T14:30:05Z

---

Comment body (markdown).

---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->

Completed with approach Z.

<!-- SECTION:FINAL_SUMMARY:END -->
```
<!-- prettier-ignore-end -->

**Marker formats:**

- Structured sections: `<!-- SECTION:{KEY}:BEGIN -->` / `<!-- SECTION:{KEY}:END -->` where KEY is `DESCRIPTION`, `PLAN`, `NOTES`, `FINAL_SUMMARY`
- Checklists: `<!-- AC:BEGIN -->` / `<!-- AC:END -->` and `<!-- DOD:BEGIN -->` / `<!-- DOD:END -->`
- Checklist items: `- [x] #N Text` or `- [ ] #N Text` (1-based index). An item is a line upstream's parser reads as one: unindented `- [ ] ` or `- [x] `, lowercase x, one space (`  - [ ] x`, `- [X] x`, `-[ ] x` are text; the last line of a list that ends the body is read trimmed, as upstream trims the body). Kept divergence: an item is a whole LF line, so a line holding a Unicode line separator (U+2028) is text, where upstream's `/gm` match splits it. In a marked list a leading `#N ` is dropped from the text; in an unmarked one it is part of the text (`#1 Foo`), so a save writes `- [ ] #1 #1 Foo` in markers, as upstream's does. A checklist with a row like `- [X] x` (another check mark) refuses toggles and saves with upstream's "Invalid … checkbox mark" error. A save keeps lines that are text (upstream's writer drops an indented checkbox line). As upstream does, an item is identified by its position in the list, not by the `#N` written: two items written `#1` are items 1 and 2, the UI shows and toggles them apart, and a toggle flips only that item's checkbox. A toggle carries the item's text and checked state and is refused when the item at that position now differs (the file changed before the view refreshed). An inline edit follows its item across a refresh of the same task (its position if the text and state there still match, else the one item with its text when that text was unique) and is dropped when none matches; clicking the edited item's checkbox saves the edit and the new state in one write. A save that only renumbers a list leaves it as written (upstream's `checklistItemsEqual` compares by position)
- Legacy checklists without markers are also parsed (backward compat)
- Section boundaries: `BacklogParser` and `BacklogWriter` share one scan, `src/core/sectionScanner.ts`, so an edit always replaces the text the UI showed. It ports upstream's rules, quirks included, rather than more accurate Markdown parsing. Markers: whole lines, depth-counted per family, a section's own BEGIN only right after its heading, strict AC/DoD pairing (ambiguous AC/DoD markers show no items, and edits are refused). Task headings ignore code fences and lists: `## Title` unindented with the full title only (`## Notes`, `## Plan` are not sections); an unmarked text section ends at the next `## <known section title>` line, an unmarked AC/DoD at the next `##` line, and an empty text section takes in the heading after it (so before adding a section after an empty one, the writer gives the empty one an empty marker pair, or drops it when it repeats a heading the parser reads elsewhere; upstream's writer drops empty sections). Rewriting an unmarked text section that holds a real `##` heading (per mdast-util-from-markdown) is refused with upstream's "Cannot replace … without section markers" error unless the new text keeps the old. The task panel's editor autosaves, so while the section still holds what its editing session last wrote, a save is checked against the text editing started from, as upstream's one Save is checked against the text it loaded (a typo fix or Escape after an autosave is not refused); once someone else changed the section, against the file's text. Kept text is trimmed at the end, as upstream trims it. Any body edit after which a text section or checklist would not read back as sent (or, unsent, as before) is refused and nothing is written; upstream's writer would write it. An unsent text section that took in an edited checklist may change with it, as a toggle changes it. Decision sections are found as upstream's `decisionSectionRanges` finds them: mdast's top-level depth-2 headings (ATX or setext; `## Title` exactly names a section), parsing resumed after each marked body's END. The scanner's header comment lists the divergences kept on purpose (a block owns its text, line-anchored headings, a checklist block after prose, only the first checklist section read)
- Comments (v1.46+): `<!-- COMMENTS:BEGIN -->` / `<!-- COMMENTS:END -->` under `## Comments`, between Implementation Notes and Final Summary. Each comment is `author:` (optional) and `created:` lines, then its markdown body between two `---` lines. v1.46 files wrap each comment in `<!-- COMMENT:BEGIN -->` / `<!-- COMMENT:END -->` with the body after a blank line; both are read. A `## ` line inside a comment is comment text
- Section order: a missing section is added where upstream puts it — Plan after DoD (else AC, else Description, else first); Notes after Plan (else DoD, else AC, else before Comments, else before Final Summary, else last); Final Summary after Comments (else Notes, Plan, DoD, AC, else last)

**AC/DoD data model constraint:** Upstream treats Acceptance Criteria and Definition of Done as **strictly checklist arrays** (`AcceptanceCriterion[]` with `{index, text, checked}`). Non-checklist markdown (headings, paragraphs) may exist between items in the file and is preserved during updates, but is **not part of the structured data model** — only `- [x] #N text` lines are parsed. The UI should provide structured checklist editing (add/edit/delete/toggle items), not freeform markdown editing, for these sections.

#### Folder Structure

```
backlog/
├── config.yml                    # Project configuration
├── .user                         # Local user settings (optional, not committed)
├── tasks/                        # Active task files
│   └── TASK-1 - Task-title.md
├── drafts/                       # Draft task files (pre-promotion)
│   └── DRAFT-1 - Draft-title.md
├── completed/                    # Legacy (pre-v1.54): read as archived, never written
│   └── TASK-5 - Done-task.md
├── archive/
│   ├── tasks/                    # Archived tasks (soft delete)
│   ├── drafts/                   # Archived drafts
│   └── milestones/               # Archived milestones
├── docs/                         # Project documents (supports subdirs)
│   └── doc-1 - Document-title.md
├── decisions/                    # Decision records
│   └── decision-1 - Decision-title.md
└── milestones/                   # Milestone files
    └── m-1 - Milestone-name.md
```

#### Config File (`config.yml`)

Parsed as line-by-line `key: value` (not strict YAML). Comments with `#`.

```yaml
project_name: 'My Project' # string, required
statuses: ['To Do', 'In Progress', 'Done'] # string[], valid task statuses; the last is the final ("done") status. A task status not listed is kept as written and gets its own Kanban column after these
default_status: 'To Do' # string, default for new tasks (first status if omitted)
labels: ['bug', 'feature'] # string[], predefined labels
priorities: ['Critical', 'High', 'Medium', 'Low'] # string[], highest first, any words (v1.48+; default High, Medium, Low)
types: ['bug', 'feature', 'enhancement', 'task', 'chore', 'docs', 'spike'] # string[], task types (v1.48+; these are the defaults)
projects: ['web', 'cli'] # string[], projects a task can belong to (v1.51+)
milestones: ['v1.0', 'v2.0'] # string[], predefined milestones
definition_of_done: ['Tests pass', 'Code reviewed'] # string[], default DoD for new tasks
task_prefix: 'task' # string, ID prefix (default "task" → TASK-1)
zero_padded_ids: 3 # number, pad IDs (→ TASK-001)
default_assignee: 'alice' # string (optional)
default_reporter: 'bob' # string (optional)
auto_commit: false # boolean, auto-commit changes to git
check_active_branches: true # boolean, include cross-branch tasks
active_branch_days: 30 # number, days to look back for branch tasks
remote_operations: true # boolean, enable remote branch operations
onStatusChange: './scripts/hook.sh' # string, global status change callback
bypass_git_hooks: false # boolean, skip pre-commit hooks
default_editor: 'vim' # string, editor for manual editing
auto_open_browser: true # boolean, auto-open browser on server start
default_port: 6420 # number, web server port
max_column_width: 20 # number, TUI column width
date_format: 'yyyy-mm-dd' # string, display format
```

#### File Naming Conventions

| Entity    | Prefix       | Pattern                          | Example                        |
| --------- | ------------ | -------------------------------- | ------------------------------ |
| Task      | configurable | `{TASK_PREFIX}-{N} - {Title}.md` | `TASK-1 - Add-login.md`        |
| Draft     | `draft`      | `DRAFT-{N} - {Title}.md`         | `DRAFT-3 - Explore-caching.md` |
| Document  | `doc`        | `doc-{N} - {Title}.md`           | `doc-1 - API-Reference.md`     |
| Decision  | `decision`   | `decision-{N} - {Title}.md`      | `decision-1 - Use-React.md`    |
| Milestone | `m`          | `m-{N} - {Title}.md`             | `m-1 - Launch-prep.md`         |

- Title sanitization: removes `<>:"/\|?*'(),!@#$%^&+=[]{}`, spaces → hyphens, collapse multiple hyphens
- IDs are uppercase in frontmatter (`TASK-1`) but lowercase in filenames may vary
- Zero-padding applies per config: `zero_padded_ids: 3` → `TASK-001`
- Subtask IDs use dot notation: `TASK-5.1`, `TASK-5.2`

#### Other Entity Frontmatter

**Documents** (`docs/`): `id`, `title`, `type` (`readme`|`guide`|`specification`|`other`), `created_date`, `updated_date`, `tags` (string[]). Timestamps use the task format above.

**Decisions** (`decisions/`): `id`, `title`, `date`, `status` (`proposed`|`accepted`|`rejected`|`superseded`), `updated_date` (v1.56+, stamped when an edit changes the decision; not set on create), `superseded_by` (v1.56+, the replacing decision's ID). Body sections: `## Context`, `## Decision`, `## Consequences`, `## Alternatives`, each body between `<!-- SECTION:{CONTEXT|DECISION|CONSEQUENCES|ALTERNATIVES}:BEGIN -->` / `:END -->` markers (v1.56+). A body is marked when its BEGIN marker follows the heading and blank lines only; a marked body is only the text between its markers (a `## ` line inside it is text). Any write that changes a decision wraps every unmarked section in markers, its text byte-for-byte; a write is refused when a section appears twice or an unmarked body holds a marker line (indent it to keep it as text)

**Milestones** (`milestones/`): `id`, `title`. Body: `## Description`, with no section markers. As upstream's `extractSection` reads it, the description is the text after the first `## Description` line (any letter case) of the trimmed body up to the next line starting `## ` (a fenced one too), trimmed. `sectionScanner.milestoneDescriptionRange` finds it for both the parser and `BacklogWriter.updateMilestone`, so an edit replaces only that text; a missing section is appended to the body. A frontmatter `description`, which upstream ignores, is read only when the body has no such section

#### Key Operations & Business Rules

- **Draft vs Task**: Status "Draft" → draft workflow; any other status → task workflow
- **Promote**: draft → task (new TASK-N ID, old draft file deleted)
- **Demote**: task → draft (new DRAFT-N ID, old task file deleted). The task ID is vacated, so other records' dependencies/references to it are removed
- **Archive**: moves to `archive/{tasks,drafts,milestones}/` and is the only way off the board (upstream v1.54 removed "Complete"). The record keeps its ID (never reused), status, and every link other tasks hold to it. Archived tasks are read-only until restored
- **Delete**: permanent, and only for archived tasks (archive first). Vacates the ID and removes links to it like demote. Refused while other tasks name it as parent
- **IDs**: task IDs are allocated past every ID in `tasks/`, `archive/tasks/` and `completed/`; doc/decision IDs past `archive/docs/` and `archive/decisions/` too
- **Statuses**: a task's status is kept as written, never mapped onto another (`Completed`, `Not Done` stay as they are); a configured status in other letter case groups under the configured spelling
- **Final status** (v1.56+): the last configured status (`Done` by default), compared trimmed and case-insensitively. It alone counts as done: milestone progress, the newest-first Kanban column, dependency satisfaction. A status named "Done" that is not last is not done
- **Priorities** (v1.48+): config `priorities` lists them highest first (`High, Medium, Low` when unset). Menus offer the configured list; sorting ranks by position, and a priority not configured sorts with no priority. The extension's parser keeps any stored priority (lowercased), as upstream's does
- **Dependencies**: a dependency on an archived task counts as satisfied only when it is in the final (last configured) status
- **Status callbacks**: per-task `onStatusChange` overrides global config
- **Timestamps**: `created_date` set once; `updated_date` on every modification

Always check the upstream repo (or the local checkout at `/workspace/tmp/mrlesk-Backlog.md-src/`) when:

- Adding new frontmatter field support
- Implementing sorting/ordering features
- Questions about expected behavior or compatibility

### Version Management

This project uses [Mise](https://mise.jdx.dev/) to manage Node.js and Bun versions. The `mise.toml` file pins:

- Node.js 22
- Bun (latest)

Mise automatically activates when you enter the project directory (if shell integration is set up).

### Visual proof for PRs and Features

When a change produces visible UI or observable behavior (clicking something has an effect, a file gets written, status propagates), invoke the `visual-proof` skill at `.claude/skills/visual-proof/` to produce a `showboat` markdown doc with embedded extension screenshots and verifiable command output. Do this for any UI-impacting or visually explainable feature before declaring it complete or pull-request-ready.

### Exploratory Testing with agent-browser

Use the `agent-browser` skill and CLI for visual exploratory testing of webview UIs before writing Playwright e2e tests. This is useful for:

- **Debugging e2e test failures**: Reproduce failures visually, inspect DOM state, check CSS variable resolution
- **Exploratory testing before writing e2e tests**: Interact with the UI to understand flows and discover edge cases
- **Visual regression checking**: Screenshot before/after changes at different viewport sizes

**Setup:**

```bash
bun run build                # Build webview bundles first
bun run vite &               # Start fixture dev server on port 5173
```

**Basic workflow:**

**LOAD THE agent-browser skill** first when exploratory testing! Do not skip this even if you think you know how to use the CLI tool.

```bash
agent-browser open http://localhost:5173/tasks.html   # Open a fixture
agent-browser screenshot output.png                    # Capture state
agent-browser snapshot -i                              # List interactive elements with @refs
agent-browser click @e1                                # Interact using refs
agent-browser eval "someJS()"                          # Run JS in page context
```

**Injecting webview data** (since there's no extension host, data must be injected via postMessage):

```bash
# Inject statuses first, then tasks
agent-browser eval "window.postMessage({ type: 'statusesUpdated', statuses: ['Draft', 'To Do', 'In Progress', 'Done'] }, '*')"
agent-browser eval "window.postMessage({ type: 'tasksUpdated', tasks: [...] }, '*')"

# For dashboard (use correct field names from DashboardStats type):
agent-browser eval "window.postMessage({ type: 'statsUpdated', stats: { totalTasks: 7, byStatus: {...}, byPriority: {...}, milestones: [{ name: 'v1.0', total: 4, done: 1 }] } }, '*')"

# For task detail (use TaskDetailData type):
agent-browser eval "window.postMessage({ type: 'taskData', data: { task: {...}, statuses: [...], priorities: [...], ... } }, '*')"
```

**Important notes:**

- The VS Code mock is NOT auto-installed when navigating directly (only via Playwright's `installVsCodeMock`). Interactions that call `vscode.postMessage()` will log to console but won't be captured in a test helper.
- Use `agent-browser eval` (not `evaluate`) to run JavaScript
- `agent-browser scroll right` scrolls the page body, not inner scrollable elements. For elements with `overflow-x: auto` (like the kanban board), use `agent-browser eval "document.querySelector('.kanban-board').scrollLeft = 300"` instead.
- Set viewport to test sidebar dimensions: `agent-browser set viewport 400 600`
- Always re-run `agent-browser snapshot -i` after DOM changes to get fresh element refs
- Data shapes must match the TypeScript interfaces exactly (e.g., `totalTasks` not `total`, `done` not `completed` on MilestoneStats)

**Fixture theme variables:**

The fixtures load `vscode-theme-dark-plus.css` which sets all 44 `--vscode-*` CSS variables to VS Code Dark+ defaults. This makes fixtures render with realistic colors outside VS Code. To test with a different theme, create a new CSS file with the same variables and swap the `<link>` in the HTML fixtures.

> **Note:** The user's VS Code theme may differ from the Dark+ defaults in fixtures. Visual differences between agent-browser screenshots and the real extension are expected — structure and layout should match, but accent colors may differ.

**Fixture URLs:**

| URL                 | Webview          | Message to inject                  |
| ------------------- | ---------------- | ---------------------------------- |
| `/tasks.html`       | Kanban/List view | `statusesUpdated` + `tasksUpdated` |
| `/task-detail.html` | Task editor      | `taskData`                         |

**Testing error/empty states:**

```bash
# No backlog folder
agent-browser eval "window.postMessage({ type: 'noBacklogFolder' }, '*')"
# Switch view modes
agent-browser eval "window.postMessage({ type: 'viewModeChanged', viewMode: 'list' }, '*')"
```

# Svelte MCP guidance

You are able to use the Svelte MCP server, where you have access to comprehensive Svelte 5 and SvelteKit documentation. Here's how to use the available tools effectively:

## Available MCP Tools:

### 1. list-sections

Use this FIRST to discover all available documentation sections. Returns a structured list with titles, use_cases, and paths.
When asked about Svelte or SvelteKit topics, ALWAYS use this tool at the start of the chat to find relevant sections.

### 2. get-documentation

Retrieves full documentation content for specific sections. Accepts single or multiple sections.
After calling the list-sections tool, you MUST analyze the returned documentation sections (especially the use_cases field) and then use the get-documentation tool to fetch ALL documentation sections that are relevant for the user's task.

### 3. svelte-autofixer

Analyzes Svelte code and returns issues and suggestions.
You MUST use this tool whenever writing Svelte code before sending it to the user. Keep calling it until no issues or suggestions are returned.

### 4. playground-link

Generates a Svelte Playground link with the provided code.
After completing the code, ask the user if they want a playground link. Only call this tool after user confirmation and NEVER if code was written to files in their project.
