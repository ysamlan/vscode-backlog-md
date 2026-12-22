import * as vscode from 'vscode';
import {
  CONFLICT_SCHEME,
  ConflictFileProvider,
  taskMarkdownUri,
} from './providers/ConflictFileProvider';
import { TasksViewProvider } from './providers/TasksViewProvider';
import { TasksPanelProvider } from './providers/TasksPanelProvider';
import { TaskDetailProvider } from './providers/TaskDetailProvider';
import { ContentDetailProvider } from './providers/ContentDetailProvider';
import { TaskPreviewViewProvider } from './providers/TaskPreviewViewProvider';
import { BacklogParser } from './core/BacklogParser';
import { confirmTaskChange } from './providers/confirmTaskChange';
import { BacklogWriter } from './core/BacklogWriter';
import { TaskCreatePanel } from './providers/TaskCreatePanel';
import { FileWatcher } from './core/FileWatcher';
import { BacklogCli } from './core/BacklogCli';
import { createDebouncedHandler } from './core/debounce';
import type { TaskSource, DataSourceMode } from './core/types';
import { createBacklogDocumentSelector } from './language/documentSelector';
import { BacklogCompletionProvider } from './language/BacklogCompletionProvider';
import { BacklogDocumentLinkProvider } from './language/BacklogDocumentLinkProvider';
import { BacklogHoverProvider } from './language/BacklogHoverProvider';
import { initializeBacklog, type InitBacklogOptions } from './core/initBacklog';
import { projectPath } from './core/workspaceProjects';
import { BacklogWorkspaceManager, type BacklogRoot } from './core/BacklogWorkspaceManager';
import { setupAgentIntegration } from './core/agentSetup';

let fileWatcher: FileWatcher | undefined;
let crossBranchStatusBarItem: vscode.StatusBarItem | undefined;
let workspaceStatusBarItem: vscode.StatusBarItem | undefined;

/**
 * The cross-cutting surface both Tasks board hosts (sidebar `TasksViewProvider`
 * and editor-tab `TasksPanelProvider`) expose, so activation can fan updates out
 * to all of them at once instead of poking each by name.
 */
interface TasksBoardSurface {
  refresh(): Promise<void>;
  setParser(parser: BacklogParser | undefined): void;
  setWorkspaceRoot(root: string): void;
  setDataSourceMode(mode: DataSourceMode, reason?: string): void;
  setActiveEditedTaskId(taskId: string | null): void;
  checkAndSendIntegrationState(): Promise<void>;
}

export function activate(context: vscode.ExtensionContext) {
  console.log('[Backlog.md] Extension activating...');
  console.log('[Backlog.md] Extension URI:', context.extensionUri.toString());
  console.log(
    '[Backlog.md] Workspace folders:',
    vscode.workspace.workspaceFolders?.map((f) => f.uri.fsPath)
  );

  // Initialize workspace manager
  const manager = new BacklogWorkspaceManager(context.workspaceState);
  context.subscriptions.push(manager);
  const activeRoot = manager.initialize();

  const backlogFolder = activeRoot?.backlogPath;

  if (!backlogFolder) {
    console.log('[Backlog.md] No backlog folder found in workspace');
  } else {
    console.log('[Backlog.md] Found backlog folder:', backlogFolder);
  }

  function createParser(root: BacklogRoot): BacklogParser {
    const current = new BacklogParser(
      root.backlogPath,
      root.configPath,
      projectPath(root),
      vscode.workspace.isTrusted
    );
    const choice = manager.sessionChoice(root);
    if (choice) current.format.choose(choice);
    let notifying = false;
    current.format.onBlocked = async (format, message) => {
      if (notifying || current !== parser) return;
      notifying = true;
      try {
        if (format !== 'ambiguous') {
          await vscode.window.showWarningMessage(message);
          return;
        }
        const choice = await vscode.window.showWarningMessage(
          message,
          {
            modal: true,
            detail: `${root.backlogPath}\nThis choice applies to this session. Only select 1.x if you know this project uses the legacy format. Retry the edit after choosing.`,
          },
          '1.x',
          '2.x'
        );
        if (current === parser && (choice === '1.x' || choice === '2.x')) {
          current.format.choose(choice);
          manager.rememberFormat(current.format);
        }
      } finally {
        notifying = false;
      }
    };
    return current;
  }

  let parser = activeRoot ? createParser(activeRoot) : undefined;
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(
      CONFLICT_SCHEME,
      new ConflictFileProvider(() => parser)
    )
  );

  function watchProject(root: BacklogRoot, current: BacklogParser): FileWatcher {
    const watcher = new FileWatcher(root.backlogPath, projectPath(root));
    const updateCheckout = () =>
      void current
        .getConfig()
        .then((config) =>
          watcher.watchCheckout(current.format.resolve() === '2.x' ? config : undefined)
        )
        .catch((error) => console.warn('[Backlog.md] Cannot watch checkout', error));
    updateCheckout();
    watcher.onDidChange((uri) => {
      if (uri.fsPath.endsWith('.md')) {
        current.format.invalidateRecords(uri.fsPath);
        current.invalidateTaskCache(uri.fsPath);
      } else {
        current.invalidateConfigCache();
        current.invalidateTaskCache();
        updateCheckout();
      }
    });
    context.subscriptions.push(watcher);
    return watcher;
  }

  // Language providers: re-registered on backlog switch (selector varies per backlog dir)
  let completionProvider: BacklogCompletionProvider | undefined;
  let linkProvider: BacklogDocumentLinkProvider | undefined;
  let hoverProvider: BacklogHoverProvider | undefined;
  let languageProviderDisposables: vscode.Disposable[] = [];

  // Ensure language provider registrations are cleaned up on deactivation
  context.subscriptions.push({
    dispose: () => languageProviderDisposables.forEach((d) => d.dispose()),
  });

  function registerLanguageProviders(activeParser: BacklogParser, backlogDir: string) {
    for (const d of languageProviderDisposables) d.dispose();
    languageProviderDisposables = [];

    const selector = createBacklogDocumentSelector(backlogDir, activeParser.getBacklogPath());
    completionProvider = new BacklogCompletionProvider(activeParser);
    linkProvider = new BacklogDocumentLinkProvider(activeParser);
    hoverProvider = new BacklogHoverProvider(activeParser);

    languageProviderDisposables.push(
      vscode.languages.registerCompletionItemProvider(
        selector,
        completionProvider,
        '-' // Trigger on '-' for task ID prefixes like TASK-
      ),
      vscode.languages.registerDocumentLinkProvider(selector, linkProvider),
      vscode.languages.registerHoverProvider(selector, hoverProvider)
    );
    console.log('[Backlog.md] Language providers registered for:', backlogDir);
  }

  if (parser && activeRoot) {
    console.log('[Backlog.md] Parser initialized');
    registerLanguageProviders(parser, activeRoot.backlogDir);
  }

  // Initialize file watcher (only if backlog folder exists)
  if (activeRoot && parser) {
    fileWatcher = watchProject(activeRoot, parser);
    console.log('[Backlog.md] File watcher initialized');
  }

  // Register Tasks view provider (unified Kanban + List view)
  const tasksProvider = new TasksViewProvider(context.extensionUri, parser, context);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('backlog.kanban', tasksProvider)
  );
  console.log('[Backlog.md] Tasks view provider registered');

  // Editor-tab host for the same Tasks board (opened on demand, synced via disk)
  const tasksPanelProvider = new TasksPanelProvider(context.extensionUri, parser, context);
  context.subscriptions.push(tasksPanelProvider);

  // Both Tasks board surfaces (sidebar + editor tab) are driven together — fan
  // every cross-cutting update out to all of them so they stay in sync.
  const tasksHosts: TasksBoardSurface[] = [tasksProvider, tasksPanelProvider];
  const workspaceRootPath = activeRoot ? projectPath(activeRoot) : undefined;
  if (workspaceRootPath) {
    tasksHosts.forEach((host) => host.setWorkspaceRoot(workspaceRootPath));
  }

  const taskPreviewProvider = new TaskPreviewViewProvider(
    context.extensionUri,
    parser,
    context,
    () => tasksHosts.forEach((host) => host.refresh())
  );
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('backlog.taskPreview', taskPreviewProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );
  tasksProvider.setTaskSelectionHandler((taskRef) => taskPreviewProvider.selectTask(taskRef));
  console.log('[Backlog.md] Task preview view provider registered');

  // Create Task Detail provider for opening task details in editor
  const taskDetailProvider = new TaskDetailProvider(context.extensionUri, parser);
  if (backlogFolder) {
    taskDetailProvider.setBacklogPath(backlogFolder);
  }
  console.log('[Backlog.md] Task detail provider created');

  // Track active edited task for board highlighting and routing
  TaskDetailProvider.onActiveTaskChanged((taskId) => {
    tasksHosts.forEach((host) => host.setActiveEditedTaskId(taskId));
  });

  // Create Content Detail provider for opening docs/decisions in editor
  const contentDetailProvider = new ContentDetailProvider(context.extensionUri, parser);
  console.log('[Backlog.md] Content detail provider created');

  // --- switchActiveBacklog: consolidated reinit logic ---
  function switchActiveBacklog(root: BacklogRoot | undefined) {
    fileWatcher?.dispose();
    fileWatcher = undefined;
    crossBranchStatusBarItem?.dispose();
    crossBranchStatusBarItem = undefined;
    TaskCreatePanel.leaveProject();
    for (const registration of languageProviderDisposables) registration.dispose();
    languageProviderDisposables = [];
    const next = root ? createParser(root) : undefined;
    parser = next;
    for (const host of tasksHosts) {
      host.setWorkspaceRoot(root ? projectPath(root) : '');
      host.setParser(next);
    }
    taskPreviewProvider.setParser(next);
    taskDetailProvider.setParser(next);
    contentDetailProvider.setParser(next);
    if (root && next) {
      taskDetailProvider.setBacklogPath(root.backlogPath);
      fileWatcher = watchProject(root, next);
      wireRefresh(fileWatcher, next);
      registerLanguageProviders(next, root.backlogDir);
      void checkCrossBranchConfig(next, context, tasksHosts, () => parser === next);
      for (const host of tasksHosts) void host.checkAndSendIntegrationState();
    }
    for (const host of tasksHosts) void host.refresh();
    updateWorkspaceStatusBar(manager);
  }

  manager.startWatching(() => taskDetailProvider.flushPendingEdits());

  // Subscribe to active root changes (e.g. from selectBacklog or addRoot)
  context.subscriptions.push(
    manager.onDidChangeActiveRoot((root) => {
      switchActiveBacklog(root);
    })
  );

  // --- Workspace status bar (shown when multiple roots) ---
  function updateWorkspaceStatusBar(mgr: BacklogWorkspaceManager) {
    const roots = mgr.getRoots();
    if (roots.length <= 1 && mgr.getActiveRoot() && !mgr.getProblems().length) {
      workspaceStatusBarItem?.hide();
      return;
    }
    if (!workspaceStatusBarItem) {
      workspaceStatusBarItem = vscode.window.createStatusBarItem(
        vscode.StatusBarAlignment.Left,
        99
      );
      workspaceStatusBarItem.command = 'backlog.selectBacklog';
      context.subscriptions.push(workspaceStatusBarItem);
    }
    const active = mgr.getActiveRoot();
    workspaceStatusBarItem.text = `$(checklist) ${active?.label ?? 'No backlog'}`;
    workspaceStatusBarItem.tooltip = active
      ? `${active.backlogPath} — Click to switch`
      : 'Click to select a backlog';
    workspaceStatusBarItem.show();
  }
  context.subscriptions.push(manager.onDidChangeRoots(() => updateWorkspaceStatusBar(manager)));
  updateWorkspaceStatusBar(manager);

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.openKanban', () => {
      vscode.commands.executeCommand('backlog.kanban.focus');
    })
  );

  // Open the Tasks board as a full editor tab (synced with the sidebar)
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.openTasksInEditor', () => {
      tasksPanelProvider.reveal();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.openTaskList', () => {
      vscode.commands.executeCommand('backlog.taskList.focus');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.openDashboard', () => {
      tasksProvider.setViewMode('dashboard');
      vscode.commands.executeCommand('backlog.kanban.focus');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.refresh', () => {
      tasksHosts.forEach((host) => host.refresh());
    })
  );

  // Register 3-way view mode toggle commands (kanban | list | drafts)
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.showListView', () => {
      tasksProvider.setViewMode('list');
      vscode.commands.executeCommand('setContext', 'backlog.viewMode', 'list');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.showKanbanView', () => {
      tasksProvider.setViewMode('kanban');
      vscode.commands.executeCommand('setContext', 'backlog.viewMode', 'kanban');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.showDraftsView', () => {
      tasksProvider.setViewMode('drafts');
      vscode.commands.executeCommand('setContext', 'backlog.viewMode', 'drafts');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.showArchivedView', () => {
      tasksProvider.setViewMode('archived');
      vscode.commands.executeCommand('setContext', 'backlog.viewMode', 'archived');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.showDocsView', () => {
      tasksProvider.setViewMode('docs');
      vscode.commands.executeCommand('setContext', 'backlog.viewMode', 'docs');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.showDecisionsView', () => {
      tasksProvider.setViewMode('decisions');
      vscode.commands.executeCommand('setContext', 'backlog.viewMode', 'decisions');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.openDocumentDetail', (docId: string) => {
      contentDetailProvider.openDocument(docId);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.openDecisionDetail', (decisionId: string) => {
      contentDetailProvider.openDecision(decisionId);
    })
  );

  // Initialize context for view mode: derive from saved state
  const savedDraftsMode = context.globalState.get<boolean>('backlog.showingDrafts', false);
  const savedViewMode = savedDraftsMode
    ? 'drafts'
    : context.globalState.get<
        'kanban' | 'list' | 'drafts' | 'completed' | 'archived' | 'dashboard' | 'docs' | 'decisions'
      >('backlog.viewMode', 'kanban');
  vscode.commands.executeCommand('setContext', 'backlog.viewMode', savedViewMode);

  // Register filter by status command (used by dashboard clickable cards)
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.filterByStatus', (status: string) => {
      const filter = status ? `status:${status}` : 'all';

      // Switch to list view and apply filter
      tasksProvider.setViewMode('list');
      vscode.commands.executeCommand('setContext', 'backlog.viewMode', 'list');
      tasksProvider.setFilter(filter);
    })
  );

  // Register filter by label command (used by task detail clickable labels)
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.filterByLabel', (label: string) => {
      // Switch to list view and apply label filter
      tasksProvider.setViewMode('list');
      vscode.commands.executeCommand('setContext', 'backlog.viewMode', 'list');
      tasksProvider.setLabelFilter(label);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      'backlog.openTaskDetail',
      (
        task: string | { taskId: string; filePath?: string; source?: TaskSource; branch?: string },
        options?: { preserveFocus?: boolean; viewColumn?: vscode.ViewColumn }
      ) => {
        taskDetailProvider.openTask(task, options);
      }
    )
  );

  // Register open markdown command
  const openMarkdownCommand = async () => {
    const taskId = TaskDetailProvider.getCurrentTaskId();
    if (!taskId) {
      vscode.window.showInformationMessage('No task is currently open');
      return;
    }
    if (!parser) {
      vscode.window.showErrorMessage('No backlog folder found');
      return;
    }
    const owner = parser;
    const task = await parser.getVisibleTask(taskId);
    if (parser === owner && task?.filePath) {
      vscode.commands.executeCommand('vscode.open', taskMarkdownUri(task));
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.openMarkdown', openMarkdownCommand)
  );

  // Backward-compatible alias for older keybindings/macros
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.openRawMarkdown', openMarkdownCommand)
  );

  // Register backlog.selectBacklog command
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.selectBacklog', async () => {
      try {
        await manager.selectBacklog(() => taskDetailProvider.flushPendingEdits());
      } catch (error) {
        void vscode.window.showErrorMessage(String(error));
      }
    })
  );

  // Register backlog init command
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.init', async (args?: { defaults?: boolean }) => {
      // Get workspace root
      const workspaceFolders = vscode.workspace.workspaceFolders;
      if (!workspaceFolders || workspaceFolders.length === 0) {
        vscode.window.showErrorMessage('No workspace folder open. Please open a folder first.');
        return;
      }

      let selectedFolder: vscode.WorkspaceFolder;
      if (workspaceFolders.length === 1) {
        selectedFolder = workspaceFolders[0];
      } else {
        const picked = await vscode.window.showWorkspaceFolderPick({
          placeHolder: 'Select workspace folder to initialize backlog in',
        });
        if (!picked) return;
        selectedFolder = picked;
      }

      // Check if this specific folder already has a backlog
      const { resolveBacklogDirectory } = await import('./core/resolveBacklogDirectory.js');
      const existingResolution = resolveBacklogDirectory(selectedFolder.uri.fsPath);
      if (existingResolution.backlogPath || existingResolution.rootConfigExists) {
        vscode.window.showInformationMessage(
          `A backlog folder or configuration already exists in ${selectedFolder.name}.`
        );
        return;
      }

      const workspaceRoot = selectedFolder.uri.fsPath;
      let options: InitBacklogOptions;

      if (args?.defaults) {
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

        const taskPrefix = await vscode.window.showInputBox({
          prompt: 'Task ID prefix (letters only, e.g. "task" → TASK-1)',
          value: 'task',
          validateInput: (value) =>
            /^[a-zA-Z]+$/.test(value) ? null : 'Prefix must contain only letters (a-z, A-Z)',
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
            return items.length >= 2 ? null : 'At least 2 statuses required';
          },
        });
        if (statusesInput === undefined) return;

        options = {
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
              prompt: 'How many days should a branch be considered active?',
              value: '30',
              validateInput: (value) => {
                const n = parseInt(value, 10);
                return n >= 1 && n <= 365 ? null : 'Enter a number between 1 and 365';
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
                const n = parseInt(value, 10);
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
                const n = parseInt(value, 10);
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

      try {
        await taskDetailProvider.flushPendingEdits();
        const newBacklogPath = initializeBacklog(workspaceRoot, options);
        console.log('[Backlog.md] Backlog initialized at:', newBacklogPath);

        // Add the new root to the manager — this fires onDidChangeActiveRoot → switchActiveBacklog
        manager.addRoot({
          backlogPath: newBacklogPath,
          configPath: resolveBacklogDirectory(workspaceRoot).configPath ?? undefined,
          backlogDir: 'backlog', // init always creates backlog/
          workspaceFolder: selectedFolder,
          label: selectedFolder.name,
        });

        vscode.window.showInformationMessage(`Backlog initialized in ${newBacklogPath}`);

        // Check agent integration after init (switchActiveBacklog already fires,
        // but we also need to check in case the view was already resolved)
        tasksProvider.checkAndSendIntegrationState();
      } catch (error) {
        vscode.window.showErrorMessage(`Failed to initialize backlog: ${error}`);
      }
    })
  );

  // Register agent integration setup command
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.setupAgentIntegration', async () => {
      const root = manager.getActiveRoot();
      const active = parser;
      if (!root || !active) {
        await vscode.window.showInformationMessage('Select a backlog before setting up agents.');
        return;
      }
      try {
        await setupAgentIntegration(
          projectPath(root),
          active,
          () => manager.getActiveRoot() === root && parser === active
        );
      } catch (error) {
        await vscode.window.showErrorMessage(`Agent setup failed: ${error}`);
      }
    })
  );

  // Register create task command (opens form to create a draft)
  const writer = new BacklogWriter(confirmTaskChange((owner) => parser === owner));
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.createTask', () => {
      const activeBacklogPath = manager.getActiveRoot()?.backlogPath;
      if (!activeBacklogPath || !parser) {
        vscode.window.showErrorMessage('No backlog folder found in workspace');
        return;
      }

      TaskCreatePanel.show(context.extensionUri, writer, parser, activeBacklogPath, {
        tasksProvider,
        taskDetailProvider,
      });
    })
  );

  // Register create milestone command
  context.subscriptions.push(
    vscode.commands.registerCommand('backlog.createMilestone', async () => {
      const activeBacklogPath = manager.getActiveRoot()?.backlogPath;
      if (!activeBacklogPath || !parser) {
        vscode.window.showErrorMessage('No backlog folder found in workspace');
        return;
      }

      const owner = parser;
      const title = await vscode.window.showInputBox({
        prompt: 'Enter milestone title',
        placeHolder: 'e.g., v1.0 Launch',
        ignoreFocusOut: true,
      });
      const normalizedTitle = title?.trim();
      if (!normalizedTitle || parser !== owner) {
        return;
      }

      try {
        const milestone = await writer.createMilestone(
          activeBacklogPath,
          normalizedTitle,
          undefined,
          parser
        );
        if (owner !== parser) return;
        parser.invalidateMilestoneCache();
        vscode.window.showInformationMessage(`Created milestone "${milestone.name}"`);
        tasksProvider.refresh();
      } catch (error) {
        vscode.window.showErrorMessage(`Failed to create milestone: ${error}`);
      }
    })
  );

  function wireRefresh(watcher: FileWatcher, owner: BacklogParser) {
    const refresh = createDebouncedHandler((uri: vscode.Uri) => {
      if (parser !== owner) return;
      for (const host of tasksHosts) void host.refresh();
      void taskPreviewProvider.refresh();
      TaskDetailProvider.onFileChanged(uri, taskDetailProvider);
    }, 300);
    watcher.onDidChange((uri) => refresh(uri));
  }
  if (fileWatcher && parser) wireRefresh(fileWatcher, parser);

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('backlog.taskIdDisplay')) {
        tasksHosts.forEach((host) => host.refresh());
      }
    })
  );

  // Check for cross-branch feature configuration and CLI availability
  if (parser) {
    const initial = parser;
    void checkCrossBranchConfig(initial, context, tasksHosts, () => initial === parser);
    tasksHosts.forEach((host) => host.checkAndSendIntegrationState());
  }

  console.log('[Backlog.md] Extension activation complete!');
}

export function deactivate() {
  if (fileWatcher) {
    fileWatcher.dispose();
  }
  if (crossBranchStatusBarItem) {
    crossBranchStatusBarItem.dispose();
  }
  if (workspaceStatusBarItem) {
    workspaceStatusBarItem.dispose();
  }
}

/**
 * Check if cross-branch features are configured.
 * Now uses native git support instead of external CLI.
 * Shows appropriate status bar indicators.
 */
async function checkCrossBranchConfig(
  parser: BacklogParser,
  context: vscode.ExtensionContext,
  tasksHosts: TasksBoardSurface[],
  isCurrent: () => boolean
): Promise<void> {
  try {
    const config = await parser.getConfig();
    if (!isCurrent()) return;
    const crossBranchEnabled =
      !config.filesystem_only &&
      (parser.format.resolve() === '2.x'
        ? config.check_active_branches !== false
        : config.check_active_branches === true);

    if (!crossBranchEnabled) {
      // Local-only mode is configured (or default) - hide status bar
      console.log('[Backlog.md] Cross-branch features not enabled in config');
      return;
    }

    // Cross-branch features are enabled - native support is now available
    console.log('[Backlog.md] Cross-branch features enabled, using native git support');

    // Create status bar item
    crossBranchStatusBarItem = BacklogCli.createStatusBarItem();
    context.subscriptions.push(crossBranchStatusBarItem);

    // Update to show cross-branch mode
    BacklogCli.updateStatusBarItem(crossBranchStatusBarItem, 'cross-branch');

    // Notify the tasks boards about the data source mode
    tasksHosts.forEach((host) => host.setDataSourceMode('cross-branch'));
  } catch (error) {
    console.error('[Backlog.md] Error checking cross-branch config:', error);
  }
}
