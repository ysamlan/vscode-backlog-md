import * as vscode from 'vscode';
import { confirmTaskChange, notifyStatusChange } from './confirmTaskChange';
import { TaskChangeCancelled } from '../core/taskConfirmation';
import { BaseViewProvider } from './BaseViewProvider';
import { BacklogParser } from '../core/BacklogParser';
import {
  WebviewMessage,
  Task,
  TaskSource,
  isArchivedTask,
  isReadOnlyTask,
  getReadOnlyTaskContext,
} from '../core/types';
import { BacklogWriter, shownChecklistItem } from '../core/BacklogWriter';
import { computeSubtasks } from '../core/BacklogParser';
import { openWorkspaceFile, isValidLinkString } from '../core/openWorkspaceFile';
import { createMarkdownRenderer } from './webviewMarkdown';

type TaskSelectionRef = {
  taskId: string;
  filePath?: string;
  source?: TaskSource;
  branch?: string;
};

type SubtaskSummary = {
  id: string;
  title: string;
  status: string;
  filePath?: string;
  source?: TaskSource;
  branch?: string;
};

export class TaskPreviewViewProvider extends BaseViewProvider {
  private selectedTaskRef: TaskSelectionRef | null = null;

  constructor(
    extensionUri: vscode.Uri,
    parser: BacklogParser | undefined,
    context?: vscode.ExtensionContext,
    private readonly onTaskUpdated?: () => void
  ) {
    super(extensionUri, parser, context);
  }

  override setParser(parser: BacklogParser | undefined) {
    if (parser === this.parser) return;
    this.selectedTaskRef = null;
    this.displayed = undefined;
    super.setParser(parser);
    this.postMessage({ type: 'taskPreviewCleared' });
  }

  protected get viewType(): string {
    return 'backlog.taskPreview';
  }

  protected getHtmlContent(webview: vscode.Webview): string {
    const styleUri = this.getResourceUri(webview, 'styles.css');
    const componentStyleUri = this.getResourceUri(webview, 'task-preview.css');
    const scriptUri = this.getResourceUri(webview, 'task-preview.js');

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource};">
    <link href="${styleUri}" rel="stylesheet">
    <link href="${componentStyleUri}" rel="stylesheet">
    <title>Task Preview</title>
</head>
<body class="task-preview-page" data-backlog-session="${this.session}">
    <div id="app"></div>
    <script type="module" src="${scriptUri}"></script>
</body>
</html>`;
  }

  public async selectTask(taskRef: TaskSelectionRef): Promise<void> {
    this.selectedTaskRef = taskRef;
    if (this._view) {
      this._view.show(true);
    } else {
      await vscode.commands.executeCommand('backlog.taskPreview.focus');
    }
    await this.refresh();
  }

  private displayed?: Task;
  async refresh(): Promise<void> {
    if (!this._view) return;

    if (!this.parser || !this.selectedTaskRef) {
      this.postMessage({ type: 'taskPreviewCleared' });
      return;
    }

    const selected = this.selectedTaskRef;
    const owner = this.parser;
    const [task, contextTasks] = await Promise.all([
      this.resolveTask(selected),
      this.getContextTasks(selected),
    ]);
    if (selected !== this.selectedTaskRef) return;
    if (!task) {
      this.postMessage({ type: 'taskPreviewCleared' });
      return;
    }

    const taskInContext =
      this.resolveTaskFromCollection(contextTasks, this.selectedTaskRef) ?? task;
    const taskWithBlocks = this.enrichTaskWithBlocks(taskInContext, contextTasks);
    const subtaskSummaries = this.resolveSubtaskSummaries(taskWithBlocks, selected, contextTasks);
    const statuses = await owner.getStatuses();
    const priorities = await owner.getPriorityOptions();
    const parseMarkdown = createMarkdownRenderer(
      this._view.webview,
      taskWithBlocks.filePath,
      owner.getBacklogPath()
    );
    const descriptionHtml = taskWithBlocks.description
      ? await parseMarkdown(taskWithBlocks.description)
      : '';
    const planHtml = taskWithBlocks.implementationPlan
      ? await parseMarkdown(taskWithBlocks.implementationPlan)
      : '';
    const notesHtml = taskWithBlocks.implementationNotes
      ? await parseMarkdown(taskWithBlocks.implementationNotes)
      : '';
    const finalSummaryHtml = taskWithBlocks.finalSummary
      ? await parseMarkdown(taskWithBlocks.finalSummary)
      : '';
    if (owner !== this.parser || this.selectedTaskRef !== selected) return;
    this.displayed = taskWithBlocks;
    this.postMessage({
      type: 'taskPreviewData',
      task: taskWithBlocks,
      statuses,
      priorities,
      descriptionHtml,
      planHtml,
      notesHtml,
      finalSummaryHtml,
      isReadOnly: isReadOnlyTask(taskWithBlocks) || isArchivedTask(taskWithBlocks),
      readOnlyReason: isReadOnlyTask(taskWithBlocks)
        ? `Task is from ${getReadOnlyTaskContext(taskWithBlocks)} and is read-only.`
        : isArchivedTask(taskWithBlocks)
          ? 'Task is archived and is read-only. Restore it to make changes.'
          : undefined,
      subtaskSummaries,
    });
  }

  protected async handleMessage(message: WebviewMessage): Promise<void> {
    if (!this.parser) return;

    const owner = this.parser;
    switch (message.type) {
      case 'refresh':
        await this.refresh();
        return;
      case 'selectTask':
        await this.selectTask({
          taskId: message.taskId,
          filePath: message.filePath,
          source: message.source,
          branch: message.branch,
        });
        return;
      case 'openTask':
        await vscode.commands.executeCommand('backlog.openTaskDetail', {
          taskId: message.taskId,
          filePath: message.filePath,
          source: message.source,
          branch: message.branch,
        });
        return;
      case 'openWorkspaceFile': {
        if (!isValidLinkString(message.relativePath)) return;
        const fragment = message.fragment ?? null;
        if (fragment !== null && !isValidLinkString(fragment)) return;
        const sourceFilePath = this.selectedTaskRef
          ? (await this.resolveTask(this.selectedTaskRef))?.filePath
          : undefined;
        if (owner !== this.parser) return;
        await openWorkspaceFile(message.relativePath, fragment, sourceFilePath);
        return;
      }
      case 'updateTask': {
        const parser = this.parser;
        const visible =
          this.parser.format?.resolve() === '2.x' && this.displayed?.id === message.taskId
            ? this.displayed
            : undefined;
        const task = visible ?? (await this.parser.getTask(message.taskId));
        if (!task) return;
        if (this.blockReadOnlyMutation(task, 'update task')) return;

        const updates: Partial<Task> = {};
        if (typeof message.updates.status === 'string') {
          updates.status = message.updates.status;
        }
        if ('priority' in message.updates) {
          const priority = await this.parser.resolvePriorityUpdate(message.updates.priority);
          if (priority !== undefined) updates.priority = priority;
        }
        if (Object.keys(updates).length === 0) {
          // A priority config no longer lists: show the stored value and current choices again
          await this.refresh();
          return;
        }

        if (this.parser !== parser) return;
        const writer = new BacklogWriter(
          confirmTaskChange(
            (owner, id) => this.parser === owner && this.selectedTaskRef?.taskId === id
          )
        );
        try {
          const movedId = visible
            ? await writer.updateTask(message.taskId, updates, parser, undefined, { visible })
            : await writer.updateTask(message.taskId, updates, parser);
          await notifyStatusChange(parser, task, movedId || task.id, updates.status);
          if (parser === this.parser && movedId && this.selectedTaskRef?.taskId === message.taskId)
            this.selectedTaskRef = { taskId: movedId };
          this.onTaskUpdated?.();
        } catch (error) {
          if (!(error instanceof TaskChangeCancelled))
            vscode.window.showErrorMessage('Failed to update task: ' + String(error));
        } finally {
          if (parser === this.parser) await this.refresh();
        }
        return;
      }
      case 'toggleChecklistItem': {
        // Resolve the task carried in the message (the one whose checkbox was clicked),
        // not selectedTaskRef, which may have changed before this message was handled.
        const task = await this.resolveTask({
          taskId: message.taskId,
          filePath: message.filePath,
          source: message.source,
          branch: message.branch,
        });
        if (!task || owner !== this.parser) return;
        if (this.blockReadOnlyMutation(task, 'update checklist items')) return;

        try {
          const writer = new BacklogWriter();
          await writer.toggleChecklistItem(
            task.id,
            message.listType,
            message.itemId,
            owner,
            shownChecklistItem(message)
          );
          this.onTaskUpdated?.();
          await this.refresh();
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to toggle checklist item: ${error}`);
        }
        return;
      }
    }
  }

  private blockReadOnlyMutation(task: Task | undefined, action: string): boolean {
    if (!task || !isReadOnlyTask(task)) return false;
    vscode.window.showErrorMessage(
      `Cannot ${action}: ${task.id} is read-only from ${getReadOnlyTaskContext(task)}.`
    );
    return true;
  }

  private async resolveTask(taskRef: TaskSelectionRef): Promise<Task | undefined> {
    if (!this.parser) return undefined;

    if (this.parser.format?.resolve() === '2.x') return this.parser.getVisibleTask(taskRef.taskId);
    const localTask = await this.parser.getTask(taskRef.taskId);
    const hasExtendedIdentity = Boolean(taskRef.filePath || taskRef.source || taskRef.branch);
    if (!hasExtendedIdentity) return localTask;

    if (localTask?.filePath && taskRef.filePath && localTask.filePath === taskRef.filePath) {
      return localTask;
    }

    const crossBranchTasks = await this.parser.getTasksWithCrossBranch();

    if (taskRef.filePath) {
      const exactByPath = crossBranchTasks.find(
        (task) => task.id === taskRef.taskId && task.filePath === taskRef.filePath
      );
      if (exactByPath) return exactByPath;
    }

    const bySource = crossBranchTasks.find(
      (task) =>
        task.id === taskRef.taskId &&
        task.source === taskRef.source &&
        task.branch === taskRef.branch
    );
    if (bySource) return bySource;

    return localTask ?? crossBranchTasks.find((task) => task.id === taskRef.taskId);
  }

  private resolveSubtaskSummaries(
    task: Task,
    taskRef: TaskSelectionRef,
    contextTasks: Task[]
  ): SubtaskSummary[] | undefined {
    if (!this.parser) return undefined;

    // Preserve explicit frontmatter subtasks before computeSubtasks() derives parent links.
    const explicitSubtasksByTaskId = new Map<string, string[]>();

    for (const contextTask of contextTasks) {
      if (contextTask.subtasks && contextTask.subtasks.length > 0) {
        explicitSubtasksByTaskId.set(contextTask.id, [...contextTask.subtasks]);
      }
    }

    computeSubtasks(contextTasks);
    const contextTask = this.resolveTaskFromCollection(contextTasks, taskRef) ?? task;

    const subtaskIds = new Set<string>([
      ...(explicitSubtasksByTaskId.get(contextTask.id) ?? []),
      ...(contextTask.subtasks ?? []),
    ]);

    if (subtaskIds.size === 0) return undefined;

    const taskById = new Map(contextTasks.map((contextTask) => [contextTask.id, contextTask]));
    const summaries = Array.from(subtaskIds)
      .map((subtaskId) => taskById.get(subtaskId))
      .filter((subtask): subtask is Task => Boolean(subtask))
      .map((subtask) => ({
        id: subtask.id,
        title: subtask.title,
        status: subtask.status,
        filePath: subtask.filePath,
        source: subtask.source,
        branch: subtask.branch,
      }));

    return summaries.length > 0 ? summaries : undefined;
  }

  private resolveTaskFromCollection(tasks: Task[], taskRef: TaskSelectionRef): Task | undefined {
    if (taskRef.filePath) {
      const byPath = tasks.find(
        (task) => task.id === taskRef.taskId && task.filePath === taskRef.filePath
      );
      if (byPath) return byPath;
    }

    const bySource = tasks.find(
      (task) =>
        task.id === taskRef.taskId &&
        task.source === taskRef.source &&
        task.branch === taskRef.branch
    );
    if (bySource) return bySource;

    return tasks.find((task) => task.id === taskRef.taskId);
  }

  private async getContextTasks(taskRef: TaskSelectionRef): Promise<Task[]> {
    if (!this.parser) return [];
    if (
      this.parser.format?.resolve() === '2.x' ||
      taskRef.source === 'remote' ||
      taskRef.source === 'local-branch'
    ) {
      return this.parser.getTasksWithCrossBranch();
    }
    return this.parser.getTasks();
  }

  private enrichTaskWithBlocks(task: Task, contextTasks: Task[]): Task {
    const blocksTaskIds = contextTasks
      .filter((candidateTask) => candidateTask.dependencies.includes(task.id))
      .map((candidateTask) => candidateTask.id);
    if (blocksTaskIds.length === 0) return task;
    return { ...task, blocksTaskIds };
  }
}
