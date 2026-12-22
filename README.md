# Backlog.md for VS Code

[![Open VSX](https://img.shields.io/open-vsx/v/ysamlan/vscode-backlog-md?label=Open%20VSX)](https://open-vsx.org/extension/ysamlan/vscode-backlog-md)
[![VS Code 1.110+](https://img.shields.io/badge/VS%20Code-1.110%2B-blue.svg)](https://code.visualstudio.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

Browse and edit [Backlog.md](https://github.com/MrLesk/Backlog.md) tasks in VS Code. Your tasks live in Markdown files that you can share with teammates and coding agents through Git.

![Task list with detail preview](docs/images/dark/list-detail.png)

![Kanban board with task cards](docs/images/light/kanban.png)

## Features

- **Kanban Board** — Drag-and-drop tasks between status columns (To Do, In Progress, Done by default). Drafts have their own view.
- **Task List** — Sortable, filterable table view with search and column customization
- **Open in an editor tab** — View the board full-width in the editor area, not just the sidebar (the "Open Board in Editor Tab" toolbar button or command). The editor tab and sidebar stay in sync; clicking a task there opens its details as an editor tab (the board is a tab-click away).
- **Rich Markdown rendering** — Including styling, images, and [Mermaid.js](https://mermaid.js.org/) diagrams. Local image paths resolve relative to the Markdown file, `assets/…` and `/assets/…` point at `backlog/assets/` (as upstream Backlog.md writes them), and other paths starting with `/` resolve from the workspace folder root. Local images must be inside an open workspace folder; HTTPS and data URI images are also supported.
- **Format-aware editing** — Status dropdowns, quick linking of dependencies, Markdown shortcuts in descriptions, and checklist management for acceptance criteria / definition-of-done
- **Real-time Sync** — File watcher automatically syncs changes from disk
- **Editor Intelligence** — Autocomplete, clickable links, and hover info for Markdown task files
- **Nested tasks** — Expand subtasks in Kanban, List and task detail. Progress counts direct children. Dragging a card keeps its parent and milestone.
- **Questions and answers (2.x)** — Ask or answer in task detail. **Needs feedback** counts tasks with open questions. Select a task’s question count to open its newest unanswered question. Clear the filter before dragging cards.
- **Documents and decisions (2.x)** — Browse ordinary Markdown without assigning IDs. Link governing decisions, follow replacements and see which records refer to a document or decision. Groma references stay readable as text.
- **Multiple projects** — Switch between workspace folders and configured 2.x child projects. Each board shows one project at a time.
- **Git branches and worktrees (2.x)** — Inspect where task values came from. Resolve conflicting IDs or refresh outdated records before editing.
- **Project-aware setup** — Review the CLI version and project directory before setting up agent instructions
- **Theme Support** — Plays nice with Light, Dark, and High Contrast themes

<details>
<summary>More screenshots</summary>

![Task detail editor](docs/images/dark/edit.png)

</details>

## Installation

### From a Marketplace

The extension is available on both the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=ysamlan.vscode-backlog-md) and [Open VSX](https://open-vsx.org/extension/ysamlan/vscode-backlog-md).

1. Open VS Code (or a compatible editor like VSCodium for Open VSX)
2. Go to Extensions (Ctrl+Shift+X / Cmd+Shift+X)
3. Search for "Backlog.md"
4. Click Install

### From VSIX File

1. Download the `.vsix` file from [GitHub Releases](https://github.com/ysamlan/vscode-backlog-md/releases)
2. In VS Code, open the Command Palette (Ctrl+Shift+P / Cmd+Shift+P)
3. Run "Extensions: Install from VSIX..."
4. Select the downloaded file

## Getting Started

Open the project folder in VS Code and select **Backlog** in the activity bar. The extension reads `backlog/`, `.backlog/` and custom locations configured in `backlog.config.yml`. For a new project, run **Backlog: Initialize Backlog** and choose 2.x with Git, 2.x without Git, or 1.x.

### Using an existing backlog

The extension reads and writes Markdown directly. We test against **Backlog.md 1.57.4 and 2.0.5**. You can keep using 1.x. Opening a folder or switching projects leaves your files alone and requires no Backlog.md CLI.

- **Choose a project** with **Backlog: Select Active Backlog** or the status bar. In a trusted workspace, 2.x `projects` entries point to folders inside the workspace folder. The root is `.`. In 1.x, project names are task categories.
- **Check an uncertain format** before editing. Some early 2.x projects have no version marker. If prompted, confirm the format for this session and retry the edit. If unsure, cancel and check the project configuration. Invalid or unsupported versions block writes.
- **Keep finished work on the board** by moving it to the last configured status. In 2.x, archiving sends finished tasks to **Completed** and unfinished tasks to **Archived**. Restore a history entry to edit it. Deleting completed work requires an extra confirmation. In 1.x, both history folders appear under **Archived**.

### Upgrading a 1.x project by choice

**Commit your changes or back up the project first.** The first 2.x `task list` command upgrades files without asking. It can turn 1.x project categories into labels, move finished archived tasks into `completed/` and refresh existing managed sections of `AGENTS.md` and `CLAUDE.md` even if you decline new instructions. The [upstream migration guide](https://github.com/MrLesk/Backlog.md/blob/v2.0.5/MIGRATING-TO-2.0.md) covers category and label changes, history moves and recovery.

For example, with `backlog.md@2.0.5` installed in the project, run these commands in that project’s folder. This shell example uses the local executable and clears `BACKLOG_CWD`, which can redirect the CLI to another project.

```sh
unset BACKLOG_CWD
./node_modules/.bin/backlog task list
./node_modules/.bin/backlog task list --completed
./node_modules/.bin/backlog task list --archived
./node_modules/.bin/backlog doctor
```

Resolve any problems reported by `doctor`. Then run `./node_modules/.bin/backlog init` in the same shell. Keep the current project name and skip advanced settings. Choose **Continue without Git** if appropriate. Review the changes and reload VS Code. The 2.0.5 CLI writes `backlog_data_version: v2.0.2` because that field identifies the last data conversion.

Agent setup is optional. **Backlog: Set Up Agent Integration** shows the directory, CLI and version before running `init` in a trusted workspace. It prefers a project installation. **Upgrade and Set Up** can change 1.x files. Backlog.md 2.x removed its MCP server, so remove old Backlog MCP settings separately and point agents to the project CLI’s `agent-instructions` command.

## Editor Intelligence

When you open a backlog task file (e.g., via "Open Markdown" or by opening a `.md` file inside `backlog/tasks/`), the extension provides smart editor features on top of the normal Markdown editing experience:

- **Frontmatter autocomplete** — Context-aware suggestions when editing `status:`, `priority:`, `milestone:`, `labels:`, `assignee:`, and `dependencies:` fields. Milestones are sourced from `backlog/milestones/*.md` first (with config fallback), and other values come from `config.yml` and existing tasks.
- **Task ID autocomplete** — Type a task prefix (e.g., `TASK-`) anywhere in the body or in `dependencies:` to see suggestions of all known task IDs with their titles.
- **Clickable task links** — Task IDs like `TASK-42` in the document body become clickable links that open the referenced task's detail view.
- **Hover info** — Hover over any task ID to see a tooltip with the task's title, status, priority, milestone, labels, and a description preview.

## Keyboard Shortcuts

Press `?` in the tasks view to see all shortcuts, or use the `?` button in the bottom-right corner.

| Key       | Action                               |
| --------- | ------------------------------------ |
| `?`       | Show keyboard shortcuts              |
| `z`       | Kanban view                          |
| `x`       | List view                            |
| `c`       | Drafts view                          |
| `v`       | Archived view                        |
| `j` / `k` | Next / previous task                 |
| `h` / `l` | Previous / next column (kanban)      |
| `Enter`   | Move keyboard focus to details panel |
| `/`       | Focus search                         |
| `n`       | Create new task                      |
| `e`       | Open edit view for focused task      |
| `r`       | Refresh views                        |
| `Esc`     | Close popup                          |

## Commands

Open the Command Palette (Ctrl+Shift+P / Cmd+Shift+P) and type "Backlog":

| Command                               | Description                                               |
| ------------------------------------- | --------------------------------------------------------- |
| **Backlog: Initialize Backlog**       | Set up a new backlog in the current workspace             |
| **Backlog: Open Kanban Board**        | Open the Kanban board view                                |
| **Backlog: Open Board in Editor Tab** | Open the board full-width in the editor area              |
| **Backlog: Open Task List**           | Open the task list view                                   |
| **Backlog: Open Dashboard**           | Open the dashboard overview                               |
| **Backlog: Show Documents**           | Browse project documents                                  |
| **Backlog: Show Decisions**           | Browse decision records                                   |
| **Backlog: Create Task**              | Create a new task file                                    |
| **Backlog: Create Milestone**         | Create a milestone in 1.x. Use the CLI for 2.x.           |
| **Backlog: Open Task Markdown**       | Open the raw Markdown file for the current task           |
| **Backlog: Select Active Backlog**    | Choose a workspace folder, root or child project          |
| **Backlog: Set Up Agent Integration** | Review the selected project’s CLI and run its agent setup |
| **Backlog: Refresh**                  | Refresh tasks from disk                                   |

## Settings

Configure extension settings in VS Code Settings (`Ctrl+,` / `Cmd+,`), then search for `Backlog`.

### Task ID Display

Use `backlog.taskIdDisplay` to control how task IDs appear in card and list views:

- `full` (default): `TASK-123`
- `number`: `123` (or `2.1` for subtask IDs like `TASK-2.1`)
- `hidden`: do not show task IDs

You can also set it in `settings.json`:

```json
{
  "backlog.taskIdDisplay": "full"
}
```

## Requirements

- VS Code 1.110.0 or later
- An open workspace folder. Git is optional for filesystem-only projects.

## Contributing

Please read our [Contributing Guidelines](CONTRIBUTING.md) for development setup and guidelines before submitting a pull request.

## License

MIT — see [LICENSE](LICENSE) for details.
