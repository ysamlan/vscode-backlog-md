import * as vscode from 'vscode';
import { confirmTaskChange, notifyStatusChange } from './confirmTaskChange';
import { TaskChangeCancelled } from '../core/taskConfirmation';
import { confirmDeletion } from './taskDeletion';
import { conflictUri } from './ConflictFileProvider';
import { createDependencyLookup, resolveDependencyBlockers } from '../core/dependencyReadiness';
import {
  WebviewMessage,
  ExtensionMessage,
  DataSourceMode,
  isTerminalStatus,
  Task,
  TaskSource,
  TaskIdDisplayMode,
  TasksViewSettings,
  isReadOnlyTask,
  getReadOnlyTaskContext,
} from '../core/types';
import { BacklogParser, computeSubtasks } from '../core/BacklogParser';
import { BacklogWriter } from '../core/BacklogWriter';
import { getPriorityOptions, type PriorityOption } from '../core/priorityConfig';
import { TaskDetailProvider } from './TaskDetailProvider';
import { StatusCallbackRunner } from '../core/StatusCallbackRunner';
import { detectIntegration, integrationPrompt } from '../core/AgentIntegrationDetector';

export type TasksViewMode =
  'kanban' | 'list' | 'drafts' | 'completed' | 'archived' | 'dashboard' | 'docs' | 'decisions';

export interface TaskSelectionRef {
  taskId: string;
  filePath?: string;
  source?: TaskSource;
  branch?: string;
}

/**
 * The surface that hosts a Tasks board webview.
 *
 * `TasksController` holds all board state and logic but never touches a
 * `WebviewView` or `WebviewPanel` directly — it communicates only through this
 * interface, so the same controller can drive the sidebar view
 * (`TasksViewProvider`, kind `'sidebar'`) or an editor tab
 * (`TasksPanelProvider`, kind `'editor'`).
 */
export interface TasksHost {
  /** Discriminator so the controller can vary select/open policy per host. */
  readonly kind: 'sidebar' | 'editor';
  /** Post a message to the webview. Safe to call when the host is not ready (no-op). */
  postMessage(message: ExtensionMessage): void;
  /** Whether the webview currently exists and can receive messages / be refreshed. */
  isReady(): boolean;
}

/**
 * Host-agnostic controller for the unified Tasks board (Kanban + List + the
 * dashboard/docs/decisions/drafts/archived tabs).
 *
 * Responsible for loading tasks/statuses/milestones, handling webview messages
 * (status changes, reordering, archive/complete/promote, view-mode switching,
 * collapse state, integration banner, etc.), and persisting view preferences.
 * Rendering host setup (HTML, message wiring, lifecycle) lives in the adapters.
 */
export class TasksController {
  private displayed = new Map<string, Task>();
  private viewMode: TasksViewMode = 'kanban';
  private milestoneGrouping: boolean = false;
  private dataSourceMode: DataSourceMode = 'local-only';
  private dataSourceReason?: string;
  private collapsedColumns: Set<string> = new Set();
  private collapsedMilestones: Set<string> = new Set();
  private activeEditedTaskId: string | null = null;
  private readonly writer = new BacklogWriter(confirmTaskChange((owner) => owner === this.parser));
  private workspaceRoot: string | undefined;
  private onSelectTask?: (taskRef: TaskSelectionRef) => void | Promise<void>;

  constructor(
    private readonly host: TasksHost,
    private parser: BacklogParser | undefined,
    private readonly context?: vscode.ExtensionContext
  ) {}

  private getTasksViewSettings(): TasksViewSettings {
    const configuredMode = vscode.workspace
      .getConfiguration('backlog')
      .get<TaskIdDisplayMode>('taskIdDisplay', 'full');

    const taskIdDisplay: TaskIdDisplayMode =
      configuredMode === 'number' || configuredMode === 'hidden' ? configuredMode : 'full';

    return { taskIdDisplay };
  }

  private session = 0;

  get projectSession() {
    return this.session;
  }

  async receive(message: WebviewMessage & { session?: string }) {
    if ((message.session ?? '0') !== String(this.session)) return;
    await this.handleMessage(message);
  }

  setParser(parser: BacklogParser | undefined): void {
    this.session++;
    this.activeEditedTaskId = null;
    this.dataSourceMode = 'local-only';
    this.dataSourceReason = undefined;
    this.displayed.clear();
    this.parser = parser;
  }

  setTaskSelectionHandler(handler: (taskRef: TaskSelectionRef) => void | Promise<void>): void {
    this.onSelectTask = handler;
  }

  /**
   * Update the active edited task ID and notify the webview for highlighting
   */
  setActiveEditedTaskId(taskId: string | null): void {
    this.activeEditedTaskId = taskId;
    this.host.postMessage({ type: 'activeEditedTaskChanged', taskId });
  }

  /**
   * Set the workspace root path for integration detection
   */
  setWorkspaceRoot(root: string): void {
    this.workspaceRoot = root;
  }

  /**
   * Load saved view mode, milestone grouping, and collapsed columns from globalState.
   * Called by the host when its webview is (re)created.
   */
  loadPersistedState(): void {
    if (!this.context) return;
    // Derive from saved state: check legacy showingDrafts flag for migration
    const legacyDrafts = this.context.globalState.get<boolean>('backlog.showingDrafts', false);
    this.viewMode = legacyDrafts
      ? 'drafts'
      : this.context.globalState.get<TasksViewMode>('backlog.viewMode', 'kanban');
    this.milestoneGrouping = this.context.globalState.get('backlog.milestoneGrouping', false);
    const savedCollapsed = this.context.globalState.get<string[]>('backlog.collapsedColumns', []);
    this.collapsedColumns = new Set(savedCollapsed);
    const savedCollapsedMilestones = this.context.globalState.get<string[]>(
      'backlog.collapsedMilestones',
      []
    );
    this.collapsedMilestones = new Set(savedCollapsedMilestones);
  }

  /**
   * Check agent integration status and send banner state to webview.
   * Respects dismissal persisted in globalState.
   */
  async checkAndSendIntegrationState(): Promise<void> {
    const root = this.workspaceRoot;
    const parser = this.parser;
    if (!this.host.isReady() || !root || !parser) return;
    const status = await detectIntegration(root);
    if (this.workspaceRoot !== root || this.parser !== parser || !this.host.isReady()) return;
    const prompt = integrationPrompt(status, parser.format.resolve());
    const dismissed = this.context?.globalState.get<boolean>(
      this.integrationDismissalKey(prompt),
      false
    );
    this.host.postMessage({
      type: 'integrationBannerState',
      prompt: dismissed ? undefined : prompt,
    });
  }

  private integrationDismissalKey(prompt?: 'setup' | 'migrate'): string {
    const key = prompt === 'migrate' ? 'migrationBannerDismissed' : 'integrationBannerDismissed';
    return `backlog.${key}.${this.workspaceRoot}`;
  }

  /**
   * Refresh the board with current data.
   * Uses cross-branch loading when configured.
   */
  async refresh(): Promise<void> {
    if (!this.host.isReady()) return;

    if (!this.parser) {
      this.host.postMessage({ type: 'noBacklogFolder' });
      return;
    }

    const parser = this.parser;
    try {
      if (this.viewMode === 'completed' && this.parser.format?.resolve() !== '2.x')
        this.viewMode = 'archived';

      // Determine which tasks to load based on mode (the dashboard sends config itself)
      if (this.viewMode === 'dashboard') {
        await this.refreshDashboard();
        return;
      }
      await this.postConfig();
      if (parser !== this.parser) return;

      if (this.viewMode === 'docs') {
        await this.refreshDocuments();
        return;
      }

      if (this.viewMode === 'decisions') {
        await this.refreshDecisions();
        return;
      }

      this.host.postMessage({ type: 'settingsUpdated', settings: this.getTasksViewSettings() });

      // Activate cross-branch mode from config
      const config = await this.parser.getConfig();
      if (parser !== this.parser) return;
      if (this.parser.format?.resolve() === '2.x') {
        this.dataSourceMode =
          config.check_active_branches !== false && !config.filesystem_only
            ? 'cross-branch'
            : 'local-only';
      } else if (config.check_active_branches) {
        this.dataSourceMode = 'cross-branch';
      }

      const archivedLoader = this.parser.getArchivedTasks();
      const completedLoader =
        this.parser.format?.resolve() === '2.x'
          ? this.parser.getCompletedTasks()
          : Promise.resolve([] as Task[]);
      let taskLoader: Promise<Task[]>;
      if (this.viewMode === 'completed') taskLoader = completedLoader;
      else if (this.viewMode === 'archived') {
        taskLoader = archivedLoader;
      } else if (this.viewMode === 'drafts') {
        taskLoader = this.parser.getDrafts();
      } else if (this.dataSourceMode === 'cross-branch') {
        taskLoader = this.parser.getTasksWithCrossBranch();
      } else {
        taskLoader = this.parser.getTasks();
      }

      const [
        tasks,
        statuses,
        milestones,
        draftCountFromFolder,
        archivedTasks,
        conflicts,
        completed,
      ] = await Promise.all([
        taskLoader,
        this.parser.getStatuses(),
        this.parser.getMilestones(),
        this.viewMode !== 'drafts'
          ? this.parser.getDrafts().then((d) => d.length)
          : Promise.resolve(0),
        archivedLoader,
        parser.getTaskConflicts(),
        completedLoader,
      ]);
      if (parser !== this.parser) return;

      this.displayed.clear();
      if (parser.format?.resolve() === '2.x') for (const t of tasks) this.displayed.set(t.id, t);
      // Compute subtask relationships from parentTaskId fields
      computeSubtasks(tasks);

      this.sendHistoryCounts(parser, archivedTasks, completed);
      const dependencyLookup = createDependencyLookup(tasks, [...archivedTasks, ...completed]);

      // Build reverse dependency map and task-by-id lookup once — O(n)
      const taskById = new Map<string, Task>();
      const reverseDeps = new Map<string, string[]>();
      for (const task of tasks) {
        taskById.set(task.id, task);
        for (const depId of task.dependencies) {
          let blocked = reverseDeps.get(depId);
          if (!blocked) {
            blocked = [];
            reverseDeps.set(depId, blocked);
          }
          blocked.push(task.id);
        }
      }

      const tasksWithBlocks = tasks.map((task) => {
        const enhanced: Task & {
          blocksTaskIds?: string[];
          subtaskProgress?: { total: number; done: number };
          blockingDependencyIds?: string[];
        } = {
          ...task,
          blocksTaskIds: reverseDeps.get(task.id) || [],
        };
        const { unsatisfied: blockingDependencyIds } = resolveDependencyBlockers(
          task,
          dependencyLookup,
          statuses
        );
        if (blockingDependencyIds.length > 0) {
          enhanced.blockingDependencyIds = blockingDependencyIds;
        }
        if (task.subtasks && task.subtasks.length > 0) {
          const total = task.subtasks.length;
          const done = task.subtasks.filter((childId) => {
            const child = taskById.get(childId);
            return isTerminalStatus(child?.status, statuses);
          }).length;
          enhanced.subtaskProgress = { total, done };
        }
        return enhanced;
      });

      // Send initial state along with data
      this.host.postMessage({ type: 'activeTabChanged', tab: this.viewMode });
      // Backward compatibility: also send legacy messages
      this.host.postMessage({
        type: 'draftsModeChanged',
        enabled: this.viewMode === 'drafts',
      });
      this.host.postMessage({
        type: 'viewModeChanged',
        viewMode:
          this.viewMode === 'drafts' ||
          this.viewMode === 'archived' ||
          this.viewMode === 'completed'
            ? 'list'
            : this.viewMode,
      });
      this.host.postMessage({
        type: 'columnCollapseChanged',
        collapsedColumns: Array.from(this.collapsedColumns),
      });
      this.host.postMessage({
        type: 'milestoneCollapseChanged',
        collapsedMilestones: Array.from(this.collapsedMilestones),
      });
      this.host.postMessage({ type: 'milestoneGroupingChanged', enabled: this.milestoneGrouping });
      this.host.postMessage({ type: 'statusesUpdated', statuses });
      this.host.postMessage({ type: 'milestonesUpdated', milestones });
      this.host.postMessage({ type: 'tasksUpdated', tasks: tasksWithBlocks, conflicts });

      // Send draft count for tab badge
      const draftCount = this.viewMode === 'drafts' ? tasks.length : draftCountFromFolder;
      this.host.postMessage({ type: 'draftCountUpdated', count: draftCount });
    } catch (error) {
      if (this.parser !== parser) return;
      console.error('[Backlog.md] Error refreshing Tasks view:', error);
      this.host.postMessage({ type: 'error', message: 'Failed to load tasks' });
    }
  }

  private async checkDrop(ids: string[]) {
    const parser = this.parser;
    if (!parser || parser.format?.resolve() !== '2.x') return;
    const displayed = new Map(this.displayed);
    const rows = new Map((await parser.getTasksWithCrossBranch()).map((t) => [t.id, t]));
    for (const id of ids) {
      const task = rows.get(id);
      const previous = displayed.get(id);
      if (
        parser !== this.parser ||
        !task ||
        isReadOnlyTask(task) ||
        isReadOnlyTask(previous) ||
        (previous &&
          (task.filePath !== previous.filePath ||
            task.fileRevision !== previous.fileRevision ||
            task.status !== previous.status ||
            task.ordinal !== previous.ordinal))
      ) {
        throw new Error(
          'Cannot move these cards. ' + id + ' is read-only or changed. Refresh the board.'
        );
      }
    }
    return rows;
  }

  async handleMessage(message: WebviewMessage): Promise<void> {
    const origin = this.parser;
    const reply = (message: ExtensionMessage) => {
      if (origin === this.parser) this.host.postMessage(message);
    };
    const refresh = () => (origin === this.parser ? this.refresh() : undefined);
    switch (message.type) {
      case 'openConflictFile': {
        const parser = this.parser;
        if (!parser) break;
        // A stale or forged webview message cannot select an arbitrary file.
        const groups = await parser.getTaskConflicts();
        const group = groups.find((group) => group.id === message.id);
        const file = group?.files.find((file) => file.path === message.path);
        if (parser === this.parser && file)
          await vscode.commands.executeCommand('vscode.open', conflictUri(file));
        break;
      }
      case 'refresh':
        await refresh();
        await this.checkAndSendIntegrationState();
        break;

      case 'openTask': {
        const ref = {
          taskId: message.taskId,
          filePath: message.filePath,
          source: message.source,
          branch: message.branch,
        };
        // From the editor-tab board, open the detail as a tab in the board's own
        // editor group (and focus it); the sidebar opens it in the default column.
        const options =
          this.host.kind === 'editor' ? { viewColumn: vscode.ViewColumn.Active } : undefined;
        const index = message.questionIndex;
        const reveal =
          typeof index === 'number' && Number.isSafeInteger(index) && index > 0
            ? { ...options, questionIndex: index }
            : options;
        vscode.commands.executeCommand('backlog.openTaskDetail', ref, reveal);
        break;
      }

      case 'selectTask': {
        const taskRef = {
          taskId: message.taskId,
          filePath: message.filePath,
          source: message.source,
          branch: message.branch,
        };
        // From the editor-tab board, a single-click opens/updates the detail as a
        // tab in the board's own editor group (reusing one detail tab), keeping
        // focus on the board so quick card-to-card browsing stays fluid.
        if (this.host.kind === 'editor') {
          vscode.commands.executeCommand('backlog.openTaskDetail', taskRef, {
            preserveFocus: true,
            viewColumn: vscode.ViewColumn.Active,
          });
          break;
        }
        // Sidebar: drive the Details preview pane...
        await this.onSelectTask?.(taskRef);
        // ...and also update the full edit view when a detail panel is already active.
        if (TaskDetailProvider.hasActivePanel()) {
          vscode.commands.executeCommand('backlog.openTaskDetail', taskRef, {
            preserveFocus: true,
          });
        }
        break;
      }

      case 'focusTaskPreview': {
        await vscode.commands.executeCommand('backlog.taskPreview.focus');
        break;
      }

      case 'updateTaskStatus': {
        const parser = this.parser;
        if (!parser) break;
        const taskId = message.taskId;
        // Get original status before update for rollback
        const visible = this.displayed.get(taskId);
        const task = visible ?? (await parser.getTask(taskId));
        if (task && isReadOnlyTask(task)) {
          reply({
            type: 'taskUpdateError',
            taskId,
            originalStatus: task.status,
            message: `Cannot update status: ${task.id} is read-only from ${getReadOnlyTaskContext(task)}.`,
          });
          break;
        }
        const originalStatus = task?.status || 'To Do';

        try {
          if (parser !== this.parser) break;
          const adjacent = message.additionalOrdinalUpdates ?? [];
          const snapshot = adjacent.length
            ? await this.checkDrop([taskId, ...adjacent.map((update) => update.taskId)])
            : undefined;
          if (parser !== this.parser) break;
          const drop =
            snapshot &&
            adjacent.map((update) => ({
              original: snapshot.get(update.taskId)!,
              ordinal: update.ordinal,
            }));
          // Update status and optionally ordinal (for cross-column drops with position)
          const updates: Partial<Task> = { status: message.status };
          if (message.ordinal !== undefined) {
            updates.ordinal = message.ordinal;
          }
          const movedId =
            visible || drop
              ? await this.writer.updateTask(taskId, updates, parser, undefined, {
                  visible,
                  ...(drop ? { drop } : {}),
                })
              : await this.writer.updateTask(taskId, updates, parser);
          if (movedId) await refresh();

          // Run status change callback
          if (task) {
            const config = await parser.getConfig();
            const backlogPath = parser.getBacklogPath();
            // The callback as YAML reads it, so quoting inside the command survives
            await StatusCallbackRunner.run(
              backlogPath,
              task.onStatusChange,
              config.on_status_change,
              {
                taskId: movedId || taskId,
                oldStatus: originalStatus,
                newStatus: message.status,
                taskTitle: task.title,
              },
              parser.getProjectRoot?.()
            );
          }

          // Also update any additional cards that needed ordinals assigned
          if (
            !drop &&
            message.additionalOrdinalUpdates &&
            message.additionalOrdinalUpdates.length > 0
          ) {
            for (const update of message.additionalOrdinalUpdates) {
              await this.writer.updateTask(update.taskId, { ordinal: update.ordinal }, parser);
            }
          }

          // Send success - no need to refresh since we did optimistic update
          reply({ type: 'taskUpdateSuccess', taskId });
        } catch (error) {
          if (!(error instanceof TaskChangeCancelled))
            console.error('Error updating task status:', error);
          reply({
            type: 'taskUpdateError',
            taskId,
            originalStatus,
            message: error instanceof Error ? error.message : 'Failed to update task status',
          });
          if (parser === this.parser && parser.format?.resolve() === '2.x') await refresh();
        }
        break;
      }

      case 'updateTask': {
        if (!this.parser) break;
        const parser = this.parser;
        const taskId = message.taskId;
        const visible = this.displayed.get(taskId);
        const task = visible ?? (await parser.getTask(taskId));
        if (!task) {
          reply({
            type: 'taskUpdateError',
            taskId,
            originalStatus: 'To Do',
            message: `Task not found: ${taskId}`,
          });
          break;
        }
        if (isReadOnlyTask(task)) {
          reply({
            type: 'taskUpdateError',
            taskId,
            originalStatus: task.status,
            message: `Cannot update task: ${task.id} is read-only from ${getReadOnlyTaskContext(task)}.`,
          });
          break;
        }

        const updates: Partial<Task> = {};
        if (typeof message.updates.status === 'string') {
          updates.status = message.updates.status;
        }
        if ('priority' in message.updates) {
          const priority = await this.parser.resolvePriorityUpdate(message.updates.priority);
          if (priority !== undefined) updates.priority = priority;
        }

        if (Object.keys(updates).length === 0) break;

        try {
          if (parser !== this.parser) break;
          const movedId = visible
            ? await this.writer.updateTask(taskId, updates, parser, undefined, { visible })
            : await this.writer.updateTask(taskId, updates, parser);
          await notifyStatusChange(parser, task, movedId || taskId, updates.status);
          if (movedId) await refresh();
          reply({ type: 'taskUpdateSuccess', taskId });
        } catch (error) {
          console.error('Error updating task:', error);
          reply({
            type: 'taskUpdateError',
            taskId,
            originalStatus: task.status,
            message: error instanceof Error ? error.message : 'Failed to update task',
          });
          if (parser === this.parser && parser.format?.resolve() === '2.x') await refresh();
        }
        break;
      }

      case 'reorderTask': {
        if (!this.parser) break;
        if (this.parser.format?.resolve() === '2.x') {
          await this.handleMessage({
            type: 'reorderTasks',
            updates: [{ taskId: message.taskId, ordinal: message.ordinal }],
          });
          break;
        }
        const taskId = message.taskId;
        const task = await this.parser.getTask(taskId);
        if (origin !== this.parser) break;
        if (task && isReadOnlyTask(task)) {
          reply({
            type: 'taskUpdateError',
            taskId,
            originalStatus: task.status,
            message: `Cannot reorder task: ${task.id} is read-only from ${getReadOnlyTaskContext(task)}.`,
          });
          break;
        }
        try {
          await this.writer.updateTask(taskId, { ordinal: message.ordinal }, this.parser);
          reply({ type: 'taskUpdateSuccess', taskId });
        } catch (error) {
          console.error('Error reordering task:', error);
          // For reorder errors, just remove saving state - no need to restore position
          // since the UI already shows the new position optimistically
          reply({ type: 'taskUpdateSuccess', taskId });
        }
        break;
      }

      case 'reorderTasks': {
        if (!this.parser) break;
        if (this.parser.format?.resolve() === '2.x') {
          const parser = this.parser;
          try {
            await this.checkDrop(message.updates.map((row) => row.taskId));
            for (const update of message.updates)
              await this.writer.updateTask(update.taskId, { ordinal: update.ordinal }, parser);
            for (const { taskId } of message.updates) reply({ type: 'taskUpdateSuccess', taskId });
          } catch (error) {
            for (const { taskId } of message.updates)
              reply({
                type: 'taskUpdateError',
                taskId,
                originalStatus: this.displayed.get(taskId)?.status ?? '',
                message: error instanceof Error ? error.message : 'Cannot reorder these cards.',
              });
            await refresh();
          }
          break;
        }
        const readonlyTasks: Task[] = [];
        for (const update of message.updates) {
          if (origin !== this.parser) return;
          const task = await this.parser.getTask(update.taskId);
          if (task && isReadOnlyTask(task)) {
            readonlyTasks.push(task);
          }
        }
        if (readonlyTasks.length > 0) {
          for (const task of readonlyTasks) {
            reply({
              type: 'taskUpdateError',
              taskId: task.id,
              originalStatus: task.status,
              message: `Cannot reorder task: ${task.id} is read-only from ${getReadOnlyTaskContext(task)}.`,
            });
          }
          for (const update of message.updates) {
            if (!readonlyTasks.some((t) => t.id === update.taskId)) {
              reply({ type: 'taskUpdateSuccess', taskId: update.taskId });
            }
          }
          break;
        }
        try {
          // Update all tasks with new ordinals
          for (const update of message.updates) {
            if (origin !== this.parser) return;
            await this.writer.updateTask(update.taskId, { ordinal: update.ordinal }, this.parser);
          }
          // Send success for each task
          for (const update of message.updates) {
            reply({ type: 'taskUpdateSuccess', taskId: update.taskId });
          }
        } catch (error) {
          console.error('Error reordering tasks:', error);
          // For reorder errors, just remove saving state
          for (const update of message.updates) {
            reply({ type: 'taskUpdateSuccess', taskId: update.taskId });
          }
        }
        break;
      }

      case 'archiveTask': {
        if (!this.parser || !message.taskId) break;
        const parser = this.parser;
        const task = this.displayed.get(message.taskId) ?? (await parser.getTask(message.taskId));
        if (!task) break;
        if (task && isReadOnlyTask(task)) {
          vscode.window.showErrorMessage(
            `Cannot archive task: ${task.id} is read-only from ${getReadOnlyTaskContext(task)}.`
          );
          break;
        }
        const confirmation = await vscode.window.showWarningMessage(
          `Archive task "${task?.title}"?`,
          { modal: true },
          'Archive'
        );

        if (confirmation === 'Archive' && this.parser === parser) {
          try {
            await this.writer.archiveTask(message.taskId, parser, task);
            await refresh();
          } catch (error) {
            vscode.window.showErrorMessage(`Failed to archive: ${error}`);
          }
        }
        break;
      }

      case 'promoteDraft': {
        if (!this.parser || !message.taskId) break;
        const draft =
          this.displayed.get(message.taskId) ?? (await this.parser.getTask(message.taskId));
        if (origin !== this.parser) break;
        if (draft && isReadOnlyTask(draft)) {
          vscode.window.showErrorMessage(
            `Cannot promote draft: ${draft.id} is read-only from ${getReadOnlyTaskContext(draft)}.`
          );
          break;
        }
        try {
          if (draft?.fileRevision)
            await this.writer.promoteDraft(message.taskId, this.parser, undefined, {
              expected: draft,
            });
          else await this.writer.promoteDraft(message.taskId, this.parser);
          await refresh();
        } catch (error) {
          if (!(error instanceof TaskChangeCancelled))
            vscode.window.showErrorMessage(`Failed to promote draft: ${error}`);
        }
        break;
      }

      case 'restoreTask': {
        if (!this.parser || !message.taskId) break;
        const parser = this.parser;
        const task = this.displayed.get(message.taskId) ?? (await parser.getTask(message.taskId));
        if (!task || parser !== this.parser) break;
        if (task && isReadOnlyTask(task)) {
          vscode.window.showErrorMessage(
            `Cannot restore task: ${task.id} is read-only from ${getReadOnlyTaskContext(task)}.`
          );
          break;
        }
        try {
          if (task.fileRevision)
            await this.writer.restoreArchivedTask(message.taskId, parser, task);
          else await this.writer.restoreArchivedTask(message.taskId, parser);
          await refresh();
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to restore task: ${error}`);
        }
        break;
      }

      case 'deleteTask': {
        if (!this.parser || !message.taskId) break;
        const parser = this.parser;
        const task = this.displayed.get(message.taskId) ?? (await parser.getTask(message.taskId));
        if (!task || isReadOnlyTask(task) || parser !== this.parser) break;
        try {
          if (await confirmDeletion(task, parser, this.writer, () => this.parser === parser))
            await refresh();
        } catch (error) {
          vscode.window.showErrorMessage('Failed to delete task. ' + error);
        }
        break;
      }

      case 'requestCompletedTasks': {
        if (!this.parser) break;
        try {
          const completedTasks = await this.parser.getCompletedTasks();
          if (origin !== this.parser) break;
          reply({ type: 'completedTasksUpdated', tasks: completedTasks });
        } catch (error) {
          console.error('[Backlog.md] Error loading completed tasks:', error);
          reply({ type: 'error', message: 'Failed to load completed tasks' });
        }
        break;
      }

      case 'setViewMode': {
        this.setViewMode(message.mode);
        break;
      }

      case 'openDocument': {
        vscode.commands.executeCommand('backlog.openDocumentDetail', message.documentId);
        break;
      }

      case 'openDecision': {
        vscode.commands.executeCommand('backlog.openDecisionDetail', message.decisionId);
        break;
      }

      case 'filterByStatus': {
        vscode.commands.executeCommand('backlog.filterByStatus', message.status);
        break;
      }

      case 'requestCreateTask': {
        vscode.commands.executeCommand('backlog.createTask');
        break;
      }

      case 'requestCreateMilestone': {
        vscode.commands.executeCommand('backlog.createMilestone');
        break;
      }

      case 'toggleColumnCollapse': {
        const status = message.status;
        if (this.collapsedColumns.has(status)) {
          this.collapsedColumns.delete(status);
        } else {
          this.collapsedColumns.add(status);
        }
        // Persist to globalState
        if (this.context) {
          await this.context.globalState.update(
            'backlog.collapsedColumns',
            Array.from(this.collapsedColumns)
          );
        }
        // Notify webview
        reply({
          type: 'columnCollapseChanged',
          collapsedColumns: Array.from(this.collapsedColumns),
        });
        break;
      }

      case 'toggleMilestoneGrouping': {
        this.milestoneGrouping = message.enabled;
        // Persist to globalState
        if (this.context) {
          await this.context.globalState.update(
            'backlog.milestoneGrouping',
            this.milestoneGrouping
          );
        }
        // Notify webview (for consistency, though UI already updated)
        reply({
          type: 'milestoneGroupingChanged',
          enabled: this.milestoneGrouping,
        });
        break;
      }

      case 'initBacklog': {
        if (message.mode === 'defaults') {
          vscode.commands.executeCommand('backlog.init', { defaults: true });
        } else {
          vscode.commands.executeCommand('backlog.init');
        }
        break;
      }

      case 'setupAgentIntegration': {
        vscode.commands.executeCommand('backlog.setupAgentIntegration');
        break;
      }

      case 'dismissIntegrationBanner': {
        if (this.context && this.workspaceRoot) {
          const dismissKey = this.integrationDismissalKey(message.prompt);
          await this.context.globalState.update(dismissKey, true);
        }
        reply({ type: 'integrationBannerState' });
        break;
      }

      case 'toggleMilestoneCollapse': {
        const milestone = message.milestone;
        if (this.collapsedMilestones.has(milestone)) {
          this.collapsedMilestones.delete(milestone);
        } else {
          this.collapsedMilestones.add(milestone);
        }
        // Persist to globalState
        if (this.context) {
          await this.context.globalState.update(
            'backlog.collapsedMilestones',
            Array.from(this.collapsedMilestones)
          );
        }
        // Notify webview
        reply({
          type: 'milestoneCollapseChanged',
          collapsedMilestones: Array.from(this.collapsedMilestones),
        });
        break;
      }
    }
  }

  /**
   * Set the data source mode and notify the webview
   */
  setDataSourceMode(mode: DataSourceMode, reason?: string): void {
    this.dataSourceMode = mode;
    this.dataSourceReason = reason;
    this.host.postMessage({ type: 'dataSourceChanged', mode, reason });
  }

  /**
   * Get the current data source mode
   */
  getDataSourceMode(): DataSourceMode {
    return this.dataSourceMode;
  }

  /**
   * Set the view mode (kanban, list, or drafts) from external command.
   * Drafts mode is treated as a special list view showing draft tasks.
   */
  setViewMode(mode: TasksViewMode): void {
    if (this.viewMode === mode) return;
    const previousMode = this.viewMode;
    this.viewMode = mode;

    const isDrafts = mode === 'drafts';
    const isArchived = mode === 'archived' || mode === 'completed';
    const isDashboard = mode === 'dashboard';
    const isDocs = mode === 'docs';
    const isDecisions = mode === 'decisions';

    if (this.context) {
      this.context.globalState.update('backlog.viewMode', mode);
      this.context.globalState.update('backlog.showingDrafts', isDrafts);
    }

    // Send unified tab message
    this.host.postMessage({ type: 'activeTabChanged', tab: mode });
    // Backward compatibility: also send legacy messages
    this.host.postMessage({ type: 'draftsModeChanged', enabled: isDrafts });
    if (!isDashboard && !isDocs && !isDecisions) {
      this.host.postMessage({
        type: 'viewModeChanged',
        viewMode: isDrafts || isArchived ? 'list' : mode,
      });
    }

    // Refresh dashboard stats when switching to dashboard
    if (isDashboard) {
      this.refreshDashboard();
      return;
    }

    // Refresh docs/decisions when switching to those tabs
    if (isDocs) {
      this.refreshDocuments();
      return;
    }
    if (isDecisions) {
      this.refreshDecisions();
      return;
    }

    // Refresh to load correct task set when switching to/from special modes
    const specialModes = ['drafts', 'completed', 'archived', 'dashboard', 'docs', 'decisions'];
    const needsRefresh = specialModes.includes(mode) || specialModes.includes(previousMode);
    if (needsRefresh) {
      this.refresh();
    }
  }

  /**
   * Set the filter in the list view from external command
   */
  setFilter(filter: string): void {
    this.host.postMessage({ type: 'setFilter', filter });
  }

  /**
   * Set the label filter in the list view from external command
   */
  setLabelFilter(label: string): void {
    this.host.postMessage({ type: 'setLabelFilter', label });
  }

  /**
   * Refresh documents list and send to webview
   */
  async refreshDocuments(): Promise<void> {
    if (!this.host.isReady() || !this.parser) return;

    const parser = this.parser;
    try {
      const documents = await parser.getDocuments();
      if (this.parser !== parser) return;
      this.host.postMessage({ type: 'activeTabChanged', tab: 'docs' });
      this.host.postMessage({ type: 'documentsUpdated', documents });
    } catch (error) {
      if (this.parser !== parser) return;
      console.error('[Backlog.md] Error refreshing documents:', error);
      this.host.postMessage({ type: 'error', message: 'Failed to load documents' });
    }
  }

  /**
   * Refresh decisions list and send to webview
   */
  async refreshDecisions(): Promise<void> {
    if (!this.host.isReady() || !this.parser) return;

    const parser = this.parser;
    try {
      const decisions = await parser.getDecisions();
      if (this.parser !== parser) return;
      this.host.postMessage({ type: 'activeTabChanged', tab: 'decisions' });
      this.host.postMessage({ type: 'decisionsUpdated', decisions });
    } catch (error) {
      if (this.parser !== parser) return;
      console.error('[Backlog.md] Error refreshing decisions:', error);
      this.host.postMessage({ type: 'error', message: 'Failed to load decisions' });
    }
  }

  private sendHistoryCounts(parser: BacklogParser, archived: Task[], completed: Task[]) {
    this.host.postMessage({
      type: 'historyCountsUpdated',
      counts:
        parser.format?.resolve() === '2.x'
          ? { completed: completed.length, archived: archived.length }
          : undefined,
    });
  }

  /** Every tab needs the project name and the configured priorities. */
  private async postConfig(): Promise<void> {
    if (!this.parser) return;
    const parser = this.parser;
    const config = await parser.getConfig();
    if (parser !== this.parser) return;
    if (['docs', 'decisions', 'dashboard'].includes(this.viewMode)) {
      const history =
        parser.format?.resolve() === '2.x'
          ? await Promise.all([parser.getArchivedTasks(), parser.getCompletedTasks()])
          : [[], []];
      if (parser !== this.parser) return;
      this.sendHistoryCounts(parser, history[0], history[1]);
    }
    this.host.postMessage({
      type: 'configUpdated',
      config: {
        projectName: config.project_name,
        ...(parser.format?.resolve() === '2.x' ? { modern: true } : {}),
        priorities: getPriorityOptions(config.priorities),
      },
    });
  }

  /**
   * Refresh dashboard statistics and send to webview
   */
  async refreshDashboard(): Promise<void> {
    if (!this.host.isReady() || !this.parser) return;

    const owner = this.parser;
    try {
      // The dashboard lists the current priorities, even when switched to from another tab
      await this.postConfig();
      if (owner !== this.parser) return;
      const [tasks, completedTasks, statuses, priorities] = await Promise.all([
        this.parser.format?.resolve() === '2.x'
          ? this.parser.getTasksWithCrossBranch()
          : this.parser.getTasks(),
        this.parser.getCompletedTasks(),
        this.parser.getStatuses(),
        this.parser.getPriorityOptions(),
      ]);
      if (owner !== this.parser) return;
      const stats = this.computeStatistics(tasks, completedTasks.length, statuses, priorities);
      this.host.postMessage({ type: 'statsUpdated', stats });
    } catch (error) {
      if (this.parser !== owner) return;
      console.error('[Backlog.md] Error refreshing dashboard stats:', error);
      this.host.postMessage({ type: 'error', message: 'Failed to load statistics' });
    }
  }

  /**
   * Compute statistics from tasks.
   * The statuses array comes from the backlog config. The last status in the list
   * is the final ("done") status for doneCount and milestone completion, as upstream.
   * byPriority lists the configured priorities highest first, then any other priority a task
   * holds; tasks with no priority are counted in noPriority, apart from a priority named "none".
   */
  private computeStatistics(
    tasks: Task[],
    completedCount: number,
    statuses: string[],
    priorities: PriorityOption[]
  ): {
    totalTasks: number;
    completedCount: number;
    doneCount: number;
    byStatus: Record<string, number>;
    byPriority: Record<string, number>;
    noPriority: number;
    milestones: Array<{ name: string; total: number; done: number }>;
  } {
    // Build byStatus dynamically: start with all config statuses (preserving order)
    // Keyed by values from task files: no prototype, so `constructor` or `__proto__` count too
    const byStatus: Record<string, number> = Object.create(null);
    for (const status of statuses) {
      byStatus[status] = 0;
    }

    const byPriority: Record<string, number> = Object.create(null);
    for (const priority of priorities) {
      byPriority[priority.value] = 0;
    }
    let noPriority = 0;

    const milestoneMap = new Map<string, { total: number; done: number }>();
    let doneCount = 0;

    for (const task of tasks) {
      byStatus[task.status] = (byStatus[task.status] || 0) + 1;
      const done = isTerminalStatus(task.status, statuses);
      if (done) doneCount++;

      if (task.priority) {
        byPriority[task.priority] = (byPriority[task.priority] || 0) + 1;
      } else {
        noPriority++;
      }

      if (task.milestone) {
        if (!milestoneMap.has(task.milestone)) {
          milestoneMap.set(task.milestone, { total: 0, done: 0 });
        }
        const m = milestoneMap.get(task.milestone)!;
        m.total++;
        if (done) m.done++;
      }
    }

    const milestones = Array.from(milestoneMap.entries())
      .map(([name, data]) => ({ name, ...data }))
      .sort((a, b) => {
        const aPct = a.total > 0 ? a.done / a.total : 0;
        const bPct = b.total > 0 ? b.done / b.total : 0;
        return aPct - bPct;
      });

    return {
      totalTasks: tasks.length,
      completedCount,
      doneCount,
      byStatus,
      byPriority,
      noPriority,
      milestones,
    };
  }
}
