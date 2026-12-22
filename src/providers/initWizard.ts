import { GitBranchService } from '../core/GitBranchService';
import * as vscode from 'vscode';
import {
  newBacklogDirectory,
  validateTaskPrefix,
  validStatuses,
  type InitBacklogOptions,
} from '../core/initBacklog';

export async function getInitOptions(
  workspaceRoot: string,
  defaults = false
): Promise<InitBacklogOptions | undefined> {
  const setup = await vscode.window.showQuickPick(
    [
      {
        label: 'Backlog.md 2.x with Git',
        description: 'Use existing Git history and branches',
        format: '2.x' as const,
        filesystemOnly: false,
      },
      {
        label: 'Backlog.md 2.x without Git',
        description: 'Work with local files only',
        format: '2.x' as const,
        filesystemOnly: true,
      },
      {
        label: 'Backlog.md 1.x',
        description: 'For projects using the legacy CLI',
        format: '1.x' as const,
        filesystemOnly: false,
      },
    ],
    { placeHolder: 'Choose the format for the new backlog' }
  );
  if (!setup) return;
  const { format } = setup;
  let filesystemOnly = setup.filesystemOnly;
  if (
    format === '2.x' &&
    !filesystemOnly &&
    !(await new GitBranchService(workspaceRoot).isGitRepository())
  ) {
    const choice = await vscode.window.showQuickPick(['Continue without Git', 'Cancel'], {
      placeHolder: 'No Git repository found. Use local Markdown files only?',
    });
    if (choice !== 'Continue without Git') return;
    filesystemOnly = true;
  }
  let options: InitBacklogOptions;

  if (defaults) {
    // Quick init with defaults
    const folderName = workspaceRoot.split(/[\\/]/).pop() || 'My Project';
    options = {
      projectName: folderName,
      taskPrefix: 'task',
      statuses: ['To Do', 'In Progress', 'Done'],
    };
  } else {
    // Customization wizard
    const folderName = workspaceRoot.split(/[\\/]/).pop() || 'My Project';

    const projectName = await vscode.window.showInputBox({
      prompt: 'Project name',
      value: folderName,
      validateInput: (value) => (value.trim() ? null : 'Project name cannot be empty'),
    });
    if (projectName === undefined) return;

    const backlogDir =
      format === '1.x'
        ? 'backlog'
        : await vscode.window.showInputBox({
            prompt: 'Backlog folder relative to the project (backlog, .backlog or a custom path)',
            value: 'backlog',
            validateInput: (value) => {
              try {
                newBacklogDirectory(value);
                return null;
              } catch (error) {
                return String(error);
              }
            },
          });
    if (backlogDir === undefined) return;
    const taskPrefix = await vscode.window.showInputBox({
      prompt: 'Task ID prefix (letters only, e.g. "task" → TASK-1)',
      value: 'task',
      validateInput: (value) =>
        validateTaskPrefix(value, format)
          ? null
          : format === '2.x'
            ? 'Use letters only. The prefixes draft, doc and decision are reserved.'
            : 'Use letters only.',
    });
    if (taskPrefix === undefined) return;

    const statusesInput = await vscode.window.showInputBox({
      prompt: 'Statuses (comma-separated)',
      value: 'To Do, In Progress, Done',
      validateInput: (value) => {
        const items = value
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (format === '1.x')
          return items.length >= 2 ? null : 'At least two statuses are required.';
        return validStatuses(items)
          ? null
          : 'Enter at least two distinct board statuses. Draft is reserved.';
      },
    });
    if (statusesInput === undefined) return;

    options = {
      backlogDir,
      projectName: projectName.trim(),
      taskPrefix: taskPrefix.trim(),
      statuses: statusesInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    };

    // Advanced settings wizard (matches upstream advanced-config-wizard flow)
    const advancedChoice = await vscode.window.showQuickPick(['No', 'Yes'], {
      placeHolder: 'Configure advanced settings now?',
    });
    if (advancedChoice === undefined) return;

    if (advancedChoice === 'Yes') {
      if (!filesystemOnly) {
        // Cross-branch tracking
        const crossBranch = await vscode.window.showQuickPick(['Yes', 'No'], {
          placeHolder: 'Check task states across active branches?',
        });
        if (crossBranch === undefined) return;
        options.checkActiveBranches = crossBranch === 'Yes';

        if (options.checkActiveBranches) {
          const remoteOps = await vscode.window.showQuickPick(['Yes', 'No'], {
            placeHolder: 'Check task states in remote branches?',
          });
          if (remoteOps === undefined) return;
          options.remoteOperations = remoteOps === 'Yes';

          const branchDays = await vscode.window.showInputBox({
            prompt:
              format === '2.x'
                ? 'Active branch age in days (0 includes all branches)'
                : 'How many days should a branch be considered active?',
            value: format === '2.x' ? '0' : '30',
            validateInput: (value) => {
              const n = /^\d+$/.test(value) ? Number(value) : NaN;
              const min = format === '2.x' ? 0 : 1;
              return n >= min && n <= 365 ? null : 'Enter a number between ' + min + ' and 365';
            },
          });
          if (branchDays === undefined) return;
          options.activeBranchDays = parseInt(branchDays, 10);
        }

        // Git settings
        const bypassHooks = await vscode.window.showQuickPick(['No', 'Yes'], {
          placeHolder: 'Bypass git hooks when committing?',
        });
        if (bypassHooks === undefined) return;
        options.bypassGitHooks = bypassHooks === 'Yes';

        const autoCommit = await vscode.window.showQuickPick(['No', 'Yes'], {
          placeHolder: 'Enable automatic commits for Backlog operations?',
        });
        if (autoCommit === undefined) return;
        options.autoCommit = autoCommit === 'Yes';
      }
      // Zero-padded IDs
      const zeroPadded = await vscode.window.showQuickPick(['No', 'Yes'], {
        placeHolder: 'Enable zero-padded IDs for consistent formatting? (e.g. TASK-001)',
      });
      if (zeroPadded === undefined) return;

      if (zeroPadded === 'Yes') {
        const padWidth = await vscode.window.showInputBox({
          prompt: 'Number of digits for zero-padding (e.g. 3 → TASK-001)',
          value: '3',
          validateInput: (value) => {
            const n = /^\d+$/.test(value) ? Number(value) : NaN;
            return n >= 1 && n <= 10 ? null : 'Enter a number between 1 and 10';
          },
        });
        if (padWidth === undefined) return;
        options.zeroPaddedIds = parseInt(padWidth, 10);
      }

      // Editor
      const editorCmd = await vscode.window.showInputBox({
        prompt: 'Default editor command (leave blank to use system default)',
        placeHolder: "e.g. 'code --wait', 'vim', 'nano'",
        value: '',
      });
      if (editorCmd === undefined) return;
      if (editorCmd.trim()) {
        options.defaultEditor = editorCmd.trim();
      }

      // Web UI settings
      const webUi = await vscode.window.showQuickPick(['No', 'Yes'], {
        placeHolder: 'Configure web UI settings now?',
      });
      if (webUi === undefined) return;

      if (webUi === 'Yes') {
        const port = await vscode.window.showInputBox({
          prompt: 'Default web UI port',
          value: '6420',
          validateInput: (value) => {
            const n = /^\d+$/.test(value) ? Number(value) : NaN;
            return n >= 1 && n <= 65535 ? null : 'Enter a port between 1 and 65535';
          },
        });
        if (port === undefined) return;
        options.defaultPort = parseInt(port, 10);

        const autoOpen = await vscode.window.showQuickPick(['Yes', 'No'], {
          placeHolder: 'Automatically open browser when starting web UI?',
        });
        if (autoOpen === undefined) return;
        options.autoOpenBrowser = autoOpen === 'Yes';
      }
    }
  }

  return { ...options, format, filesystemOnly };
}
