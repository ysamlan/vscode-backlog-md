import * as vscode from 'vscode';
import { displayTarget, recordCatalog, taskLinks } from '../core/recordLinks';
import type { BacklogRoot } from '../core/BacklogWorkspaceManager';
import { openRecord } from './openRecord';
import { confirmTaskChange } from './confirmTaskChange';
import { TaskChangeCancelled } from '../core/taskConfirmation';
import { confirmDeletion } from './taskDeletion';
import { taskMarkdownUri } from './ConflictFileProvider';
import { createDependencyLookup, resolveDependencyBlockers } from '../core/dependencyReadiness';
import * as fs from 'fs';
import * as path from 'path';
import { BacklogParser, computeSubtasks } from '../core/BacklogParser';
import {
  BacklogWriter,
  computeContentHash,
  FileConflictError,
  shownChecklistItem,
  type SectionEditSession,
} from '../core/BacklogWriter';
import {
  isArchivedTask,
  questionOwner,
  isReadOnlyTask,
  getReadOnlyTaskContext,
  type Task,
  type TaskSource,
} from '../core/types';
import { StatusCallbackRunner } from '../core/StatusCallbackRunner';
import { openWorkspaceFile, isValidLinkString } from '../core/openWorkspaceFile';
import { createMarkdownRenderer, getWebviewResourceRoots } from './webviewMarkdown';
import type { TaskDetailData } from '../webview/lib/types';
import type { QuestionPost } from '../core/taskQuestions';
import { answerDecision, readDecisions } from '../core/modernDecisions';

interface OpenTaskRequest {
  taskId: string;
  filePath?: string;
  source?: TaskSource;
  branch?: string;
}

/**
 * Provides a webview panel for displaying task details
 *
 * This provider loads a compiled Svelte component (TaskDetail.svelte) that handles
 * all UI rendering. The provider is responsible for:
 * - Loading the Svelte bundle and styles
 * - Computing task data and sending it via postMessage
 * - Handling field updates and checklist toggles from the webview
 * - Conflict detection when files are modified externally
 */
export class TaskDetailProvider {
  private static currentPanel: vscode.WebviewPanel | undefined;
  private static currentTaskId: string | undefined;
  private displayed?: Task;
  private links?: TaskDetailData['recordLinks'];
  private linkTask?: Task;
  private linkVersion = 0;
  private mounting?: {
    taskId: string;
    filePath?: string;
    questionIndex?: number;
  };
  private static currentTaskRef: OpenTaskRequest | undefined;
  private static currentFileHash: string | undefined;
  private static currentFilePath: string | undefined;
  /**
   * What the latest text editor session on each field last wrote, and in which task file
   * (TaskUpdateOptions). One per field: only the open panel's editors save.
   */
  private static readonly editSessions = new Map<
    string,
    SectionEditSession & { filePath: string }
  >();
  private readonly writer = new BacklogWriter(
    confirmTaskChange(
      (owner, id) => owner === this.parser && TaskDetailProvider.currentTaskId === id
    )
  );

  /**
   * Get the currently displayed task ID (for command palette commands)
   */
  public static getCurrentTaskId(): string | undefined {
    return TaskDetailProvider.currentTaskId;
  }

  /**
   * Check if a task detail panel is currently active and visible
   */
  public static hasActivePanel(): boolean {
    return TaskDetailProvider.currentPanel !== undefined && TaskDetailProvider.currentPanel.visible;
  }

  private static onActiveTaskChangedCallback: ((taskId: string | null) => void) | undefined;

  /**
   * Register a callback that fires when the active edited task changes
   */
  public static onActiveTaskChanged(callback: (taskId: string | null) => void): void {
    TaskDetailProvider.onActiveTaskChangedCallback = callback;
  }

  private static notifyActiveTaskChanged(taskId: string | null): void {
    TaskDetailProvider.onActiveTaskChangedCallback?.(taskId);
  }

  private backlogPath: string | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private parser: BacklogParser | undefined,
    private readonly linkRoots?: () => BacklogRoot[]
  ) {}

  setBacklogPath(backlogPath: string): void {
    this.backlogPath = backlogPath;
  }

  private readonly saves = new Set<Promise<void>>();
  private flushId = 0;
  private readonly unsaved = new Map<string, string>();

  private async recoverEdits(content: string) {
    const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content });
    await vscode.window.showTextDocument(doc, { preview: false });
    void vscode.window.showWarningMessage(
      'Some task changes could not be saved. A copy is open in an untitled editor.'
    );
  }

  /** The webview posts any debounced saves before acknowledging the request.
   * Keep their parser and conflict checks alive until the writes finish. */
  async flushPendingEdits(
    recover: (content: string) => Promise<void> = (content) => this.recoverEdits(content)
  ): Promise<void> {
    const panel = TaskDetailProvider.currentPanel;
    if (!panel) return;
    const requestId = ++this.flushId;
    let compositions: string[] = [];
    const acknowledged = await new Promise<boolean>((resolve) => {
      const finish = (result: boolean) => {
        clearTimeout(timer);
        listener.dispose();
        close.dispose();
        resolve(result);
      };
      const listener = panel.webview.onDidReceiveMessage((message) => {
        if (message.type === 'editsFlushed' && message.requestId === requestId) {
          if (Array.isArray(message.compositions))
            compositions = message.compositions.filter((item: unknown) => typeof item === 'string');
          finish(true);
        }
      });
      const close = panel.onDidDispose(() => finish(true));
      const timer = setTimeout(() => finish(false), 3000);
      void panel.webview.postMessage({ type: 'flushEdits', requestId }).then(
        (sent) => {
          if (!sent) finish(false);
        },
        () => finish(false)
      );
    });
    if (!acknowledged && panel === TaskDetailProvider.currentPanel)
      throw new Error(
        'The task editor did not respond. Save or close it before switching backlogs.'
      );
    await Promise.all([...this.saves]);
    if (panel !== TaskDetailProvider.currentPanel || (!this.unsaved.size && !compositions.length))
      return;
    const sections = [...this.unsaved].map(([field, value]) => '## ' + field + '\n\n' + value);
    sections.push(...compositions);
    await recover(
      [
        '# ' + (TaskDetailProvider.currentTaskId ?? 'Task') + ' — unsaved changes',
        ...sections,
      ].join('\n\n')
    );
    this.unsaved.clear();
  }

  setParser(parser: BacklogParser | undefined): void {
    if (parser !== this.parser) {
      TaskDetailProvider.currentPanel?.dispose();
      TaskDetailProvider.editSessions.clear();
      this.displayed = undefined;
    }
    this.parser = parser;
  }

  /**
   * Handle file change events from the FileWatcher.
   * Refreshes the view if the changed file matches the currently displayed task.
   */
  public static onFileChanged(uri: vscode.Uri, provider: TaskDetailProvider): void {
    if (
      this.currentPanel &&
      this.currentTaskId &&
      uri.fsPath === provider.parser?.getBacklogPath()
    ) {
      void provider.openTask(this.currentTaskId, { preserveFocus: true });
      return;
    }
    if (!this.currentPanel || !this.currentTaskId || !this.currentFilePath) {
      return;
    }

    if (uri.fsPath === this.currentFilePath) {
      if (!fs.existsSync(uri.fsPath)) {
        vscode.window.showWarningMessage(
          `Task file was deleted: ${uri.fsPath.split('/').pop() || uri.fsPath}`
        );
        this.currentPanel?.dispose();
        return;
      }

      provider.openTask(this.currentTaskRef ?? this.currentTaskId, { preserveFocus: true });
    }
  }

  /**
   * Open or update the task detail panel for a specific task
   */
  async openTask(
    taskRef: string | OpenTaskRequest,
    options?: {
      preserveFocus?: boolean;
      viewColumn?: vscode.ViewColumn;
      expectedRevision?: string;
      questionIndex?: number;
    }
  ): Promise<void> {
    if (!this.parser) {
      vscode.window.showErrorMessage('No backlog folder found');
      return;
    }

    const requestedTask = typeof taskRef === 'string' ? { taskId: taskRef } : taskRef;
    const parser = this.parser;
    const [task, snapshot] = await Promise.all([
      this.resolveTaskForOpen(requestedTask),
      parser.format?.resolve() === '2.x' ? this.loadView(parser) : undefined,
    ]);
    if (parser !== this.parser) return;
    if (!task) {
      vscode.window.showErrorMessage(`Task ${requestedTask.taskId} not found`);
      return;
    }

    if (
      options?.expectedRevision &&
      (task.fileRevision !== options.expectedRevision ||
        task.filePath !== requestedTask.filePath ||
        task.fieldSources?.content)
    ) {
      void vscode.window.showWarningMessage('The referring task changed. Reopen the link.');
      return;
    }
    if (TaskDetailProvider.currentTaskId !== task.id) this.unsaved.clear();
    this.displayed = task;
    // Capture file state for conflict detection and auto-refresh
    if (task.filePath && fs.existsSync(task.filePath)) {
      const fileContent = fs.readFileSync(task.filePath, 'utf-8');
      TaskDetailProvider.currentFileHash = computeContentHash(fileContent);
      TaskDetailProvider.currentFilePath = task.filePath;
    } else {
      TaskDetailProvider.currentFileHash = undefined;
      TaskDetailProvider.currentFilePath = undefined;
    }

    // Default placement is the first editor column (sidebar-originated opens).
    // The editor-tab board passes ViewColumn.Active so the detail opens as a tab
    // in the board's own editor group rather than a split.
    const column = options?.viewColumn ?? vscode.ViewColumn.One;

    // If we already have a panel, show it and update content
    if (TaskDetailProvider.currentPanel) {
      if (
        this.mounting &&
        (options?.questionIndex ||
          this.mounting.taskId !== task.id ||
          this.mounting.filePath !== task.filePath)
      ) {
        this.mounting = {
          taskId: task.id,
          filePath: task.filePath,
          questionIndex: options?.questionIndex,
        };
      }
      // Keep an existing detail panel where the user has it (don't yank it to a
      // new column on every peek); only fall back to `column` if it has none.
      const revealColumn = TaskDetailProvider.currentPanel.viewColumn ?? column;
      TaskDetailProvider.currentPanel.reveal(revealColumn, options?.preserveFocus);
      TaskDetailProvider.currentPanel.title = `${task.id}: ${task.title}`;
      TaskDetailProvider.currentTaskId = task.id;
      TaskDetailProvider.currentTaskRef = {
        taskId: task.id,
        filePath: task.filePath,
        source: task.source,
        branch: task.branch,
      };
      await this.sendTaskData(
        TaskDetailProvider.currentPanel.webview,
        task,
        snapshot,
        options?.questionIndex
      );
      if (this.parser === parser && TaskDetailProvider.currentTaskId === task.id)
        TaskDetailProvider.notifyActiveTaskChanged(task.id);
      return;
    }

    // Otherwise, create a new panel. Honor preserveFocus here too (not just on
    // the reveal path above), so the first single-click from the editor-tab
    // board keeps focus on the board like subsequent clicks do.
    const panel = vscode.window.createWebviewPanel(
      'backlog.taskDetail',
      `${task.id}: ${task.title}`,
      { viewColumn: column, preserveFocus: options?.preserveFocus },
      {
        enableScripts: true,
        localResourceRoots: getWebviewResourceRoots(this.extensionUri),
        retainContextWhenHidden: true,
      }
    );

    TaskDetailProvider.currentPanel = panel;
    TaskDetailProvider.currentTaskId = task.id;
    TaskDetailProvider.currentTaskRef = {
      taskId: task.id,
      filePath: task.filePath,
      source: task.source,
      branch: task.branch,
    };
    panel.webview.html = this.getHtmlContent(panel.webview, task.title);

    // Only use the navigation target on the new panel's initial refresh. The timer
    // can fire before the webview has mounted, and file refreshes must not steal focus.
    this.mounting = {
      taskId: task.id,
      filePath: task.filePath,
      questionIndex: options?.questionIndex,
    };
    // Send task data after a short delay to ensure component is mounted
    setTimeout(() => {
      if (
        parser === this.parser &&
        this.mounting &&
        panel === TaskDetailProvider.currentPanel &&
        TaskDetailProvider.currentTaskId === task.id &&
        TaskDetailProvider.currentTaskRef?.filePath === task.filePath
      )
        this.sendTaskData(panel.webview, task, snapshot);
    }, 100);

    // Handle messages from the webview
    panel.webview.onDidReceiveMessage(async (message) => {
      if (parser !== this.parser || TaskDetailProvider.currentPanel !== panel) return;
      if (message.type === 'refresh' && this.mounting) {
        const target = this.mounting;
        this.mounting = undefined;
        const ref = TaskDetailProvider.currentTaskRef;
        if (
          target.questionIndex &&
          ref &&
          ref.taskId === target.taskId &&
          ref.filePath === target.filePath
        ) {
          await this.openTask(ref, { questionIndex: target.questionIndex });
          return;
        }
      }
      const pending = this.handleMessage(message);
      if (
        message.type === 'changeDecision' ||
        message.type === 'postQuestion' ||
        (message.type === 'updateField' &&
          message.field !== 'status' &&
          message.field !== 'assignee')
      )
        this.saves.add(pending);
      try {
        await pending;
      } finally {
        this.saves.delete(pending);
      }
    });

    // Track visibility changes for active task highlighting
    panel.onDidChangeViewState(() => {
      if (panel.visible) {
        TaskDetailProvider.notifyActiveTaskChanged(TaskDetailProvider.currentTaskId ?? null);
      } else {
        TaskDetailProvider.notifyActiveTaskChanged(null);
      }
    });

    // Reset when the panel is closed
    panel.onDidDispose(() => {
      if (TaskDetailProvider.currentPanel !== panel) return;
      this.unsaved.clear();
      TaskDetailProvider.currentPanel = undefined;
      TaskDetailProvider.currentTaskId = undefined;
      TaskDetailProvider.currentTaskRef = undefined;
      TaskDetailProvider.currentFileHash = undefined;
      TaskDetailProvider.currentFilePath = undefined;
      TaskDetailProvider.notifyActiveTaskChanged(null);
    });

    TaskDetailProvider.notifyActiveTaskChanged(task.id);
  }

  /**
   * Resolve a task by identity for detail-open actions.
   * Prefers exact filePath matches from cross-branch task loading when provided,
   * while preserving local getTask behavior for legacy ID-only callers.
   */
  private async resolveTaskForOpen(taskRef: OpenTaskRequest): Promise<Task | undefined> {
    if (!this.parser) return undefined;

    if (this.parser.format?.resolve() === '2.x') return this.parser.getVisibleTask(taskRef.taskId);
    const localTask = await this.parser.getTask(taskRef.taskId);
    const hasExtendedIdentity = Boolean(taskRef.filePath || taskRef.source || taskRef.branch);
    if (!hasExtendedIdentity) {
      return localTask;
    }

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

  /**
   * Get URI for a resource file
   */
  private getResourceUri(webview: vscode.Webview, ...pathSegments: string[]): vscode.Uri {
    return webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', ...pathSegments)
    );
  }

  /**
   * Generate HTML content for the webview (loads Svelte bundle)
   */
  private getHtmlContent(webview: vscode.Webview, taskTitle: string): string {
    const styleUri = this.getResourceUri(webview, 'styles.css');
    const scriptUri = this.getResourceUri(webview, 'task-detail.js');

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource};">
    <link href="${styleUri}" rel="stylesheet">
    <link href="${this.getResourceUri(webview, 'task-detail.css')}" rel="stylesheet">
    <title>${this.escapeHtml(taskTitle)}</title>
</head>
<body class="task-detail-page">
    <div id="app"></div>
    <script type="module" src="${scriptUri}"></script>
</body>
</html>`;
  }

  /**
   * Send task data to the webview
   */
  private async loadView(parser: BacklogParser, task?: Task) {
    const [
      contextTasks,
      statuses,
      uniqueLabels,
      uniqueAssignees,
      configMilestones,
      archivedTasks,
      localTasks,
    ] = await Promise.all([
      task ? this.getContextTasks(task) : parser.getTasksWithCrossBranch(),
      parser.getStatuses(),
      parser.getUniqueLabels(),
      parser.getUniqueAssignees(),
      parser.getMilestones(),
      parser.format?.resolve() === '2.x' ? parser.getHistoryTasks() : parser.getArchivedTasks(),
      parser.getTasks(),
    ]);
    return {
      contextTasks,
      statuses,
      uniqueLabels,
      uniqueAssignees,
      configMilestones,
      archivedTasks,
      localTasks,
    };
  }

  private async sendTaskData(
    webview: vscode.Webview,
    task: Task,
    snapshot?: Awaited<ReturnType<TaskDetailProvider['loadView']>>,
    questionIndex?: number
  ): Promise<void> {
    if (!this.parser) return;

    const owner = this.parser;
    try {
      const {
        contextTasks,
        statuses,
        uniqueLabels,
        uniqueAssignees,
        configMilestones,
        archivedTasks,
        localTasks,
      } = snapshot ?? (await this.loadView(this.parser, task));
      const contextTask = this.resolveTaskFromCollection(contextTasks, task) ?? task;

      // Combine config milestones with unique milestones from tasks
      const milestoneOptions = configMilestones.map((milestone) => ({
        id: milestone.id,
        label: milestone.name,
      }));
      const knownMilestoneIds = new Set(milestoneOptions.map((option) => option.id));
      const taskMilestones = [
        ...new Set(contextTasks.map((t) => t.milestone).filter(Boolean)),
      ] as string[];
      for (const milestone of taskMilestones) {
        if (!knownMilestoneIds.has(milestone)) {
          milestoneOptions.push({ id: milestone, label: milestone });
          knownMilestoneIds.add(milestone);
        }
      }

      const blocksTaskIds = contextTasks
        .filter((candidateTask) => candidateTask.dependencies.includes(contextTask.id))
        .map((candidateTask) => candidateTask.id);

      const linkableTasks = localTasks
        .filter(
          (candidateTask) => candidateTask.id !== contextTask.id && candidateTask.folder === 'tasks'
        )
        .map((candidateTask) => ({
          id: candidateTask.id,
          title: candidateTask.title,
          status: candidateTask.status,
        }))
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

      // Check if task is blocked by active dependencies and track unresolved links
      const { missing: missingDependencyIds, unsatisfied } = resolveDependencyBlockers(
        contextTask,
        createDependencyLookup(contextTasks, archivedTasks),
        statuses
      );
      const isBlocked = unsatisfied.length > 0;

      // Parse body section markdown
      const parseMarkdown = createMarkdownRenderer(
        webview,
        task.filePath,
        this.parser.getBacklogPath()
      );
      const descriptionHtml = task.description ? await parseMarkdown(task.description) : '';
      const planHtml = task.implementationPlan ? await parseMarkdown(task.implementationPlan) : '';
      const notesHtml = task.implementationNotes
        ? await parseMarkdown(task.implementationNotes)
        : '';
      const finalSummaryHtml = task.finalSummary ? await parseMarkdown(task.finalSummary) : '';

      const modern = owner.format?.resolve() === '2.x';
      const questions = contextTask.questions ?? [];
      const decisions =
        modern &&
        !contextTask.fieldSources?.content &&
        !isReadOnlyTask(contextTask) &&
        questions.some((q) => q.decisionId)
          ? readDecisions(owner.getBacklogPath())
          : [];
      const questionData =
        modern || questions.length || contextTask.questionError
          ? {
              writable:
                modern &&
                !!contextTask.fileRevision &&
                !contextTask.questionError &&
                !isArchivedTask(contextTask) &&
                !isReadOnlyTask(contextTask),
              rows: await Promise.all(
                questions.map(async (question) => ({
                  question,
                  html: await parseMarkdown(question.body),
                  answerHtml: question.answer
                    ? await parseMarkdown(question.answer.body)
                    : undefined,
                  decision: answerDecision(decisions, contextTask.id, question),
                }))
              ),
            }
          : undefined;

      // Compute parent task info
      let parentTask: { id: string; title: string } | undefined;
      if (contextTask.parentTaskId) {
        let parent = this.findPreferredTaskById(
          contextTasks,
          contextTask.parentTaskId,
          contextTask
        );
        if (!parent) {
          parent = await this.parser!.getTask(contextTask.parentTaskId);
        }
        if (parent) {
          parentTask = { id: parent.id, title: parent.title };
        }
      }

      // Compute subtask summaries
      computeSubtasks(contextTasks);
      let subtaskSummaries: Array<{ id: string; title: string; status: string }> | undefined;
      if (contextTask.subtasks && contextTask.subtasks.length > 0) {
        const summaries: Array<{ id: string; title: string; status: string }> = [];
        for (const childId of contextTask.subtasks) {
          const child = this.findPreferredTaskById(contextTasks, childId, contextTask);
          if (child) {
            summaries.push({ id: child.id, title: child.title, status: child.status });
          }
        }
        if (summaries.length > 0) {
          subtaskSummaries = summaries;
        }
      }

      const data: TaskDetailData = {
        task: contextTask,
        questions: questionData,
        statuses,
        priorities: await this.parser.getPriorityOptions(),
        uniqueLabels,
        uniqueAssignees,
        milestones: milestoneOptions,
        blocksTaskIds,
        linkableTasks,
        isBlocked,
        missingDependencyIds: missingDependencyIds.length > 0 ? missingDependencyIds : undefined,
        descriptionHtml,
        planHtml,
        notesHtml,
        finalSummaryHtml,
        isDraft: task.folder === 'drafts',
        isArchived: isArchivedTask(task),
        isReadOnly: isReadOnlyTask(task),
        readOnlyReason: isReadOnlyTask(task)
          ? `Task is from ${getReadOnlyTaskContext(task)} and is read-only.`
          : undefined,
        parentTask,
        subtaskSummaries,
      };

      if (
        webview !== TaskDetailProvider.currentPanel?.webview ||
        task.id !== TaskDetailProvider.currentTaskId
      )
        return;
      this.links = modern
        ? {
            ...taskLinks(contextTask, recordCatalog(owner, this.linkRoots?.())),
            version: ++this.linkVersion,
          }
        : undefined;
      this.linkTask = contextTask;
      if (this.links) data.recordLinks = this.links;
      this.displayed = contextTask;
      if (
        questionIndex &&
        data.questions?.rows.some(({ question }) => question.index === questionIndex)
      )
        data.focusQuestion = questionIndex;
      webview.postMessage({ type: 'taskData', data });
    } catch (error) {
      console.error('[Backlog.md] Error sending task data:', error);
      webview.postMessage({ type: 'error', message: 'Failed to load task data' });
    }
  }

  private async getContextTasks(task: Task): Promise<Task[]> {
    if (!this.parser) return [];
    if (
      this.parser.format?.resolve() === '2.x' ||
      task.source === 'remote' ||
      task.source === 'local-branch'
    ) {
      return this.parser.getTasksWithCrossBranch();
    }
    return this.parser.getTasks();
  }

  private resolveTaskFromCollection(tasks: Task[], task: Task): Task | undefined {
    if (task.filePath) {
      const byPath = tasks.find(
        (candidate) => candidate.id === task.id && candidate.filePath === task.filePath
      );
      if (byPath) return byPath;
    }
    const bySource = tasks.find(
      (candidate) =>
        candidate.id === task.id &&
        candidate.source === task.source &&
        candidate.branch === task.branch
    );
    if (bySource) return bySource;
    return tasks.find((candidate) => candidate.id === task.id);
  }

  private findPreferredTaskById(
    tasks: Task[],
    taskId: string,
    contextTask: Task
  ): Task | undefined {
    const sameSourceAndBranch = tasks.find(
      (candidate) =>
        candidate.id === taskId &&
        candidate.source === contextTask.source &&
        candidate.branch === contextTask.branch
    );
    if (sameSourceAndBranch) return sameSourceAndBranch;

    const sameSource = tasks.find(
      (candidate) => candidate.id === taskId && candidate.source === contextTask.source
    );
    if (sameSource) return sameSource;

    return tasks.find((candidate) => candidate.id === taskId);
  }

  /**
   * Handle messages from the webview
   */
  private async handleMessage(message: {
    type: string;
    taskId?: string;
    post?: QuestionPost;
    questionOwner?: string;
    requestId?: number;
    version?: number;
    index?: number;
    successor?: boolean;
    filePath?: string;
    parentTaskId?: string;
    milestoneTitle?: string;
    listType?: 'acceptanceCriteria' | 'definitionOfDone';
    itemId?: number;
    itemText?: string;
    itemChecked?: boolean;
    field?: string;
    value?: string | string[];
    base?: string;
    label?: string;
    relativePath?: string;
    fragment?: string | null;
  }): Promise<void> {
    const origin = this.parser;
    const originalId = TaskDetailProvider.currentTaskId;
    const stillOpen = () =>
      origin === this.parser && originalId === TaskDetailProvider.currentTaskId;
    switch (message.type) {
      case 'openTaskLink':
      case 'changeDecision': {
        const visible = this.displayed;
        const links = this.links;
        if (
          !origin ||
          !visible ||
          !links ||
          this.linkTask !== visible ||
          message.version !== links.version ||
          message.taskId !== visible.id ||
          visible.id !== originalId ||
          origin.format.resolve() !== '2.x'
        )
          return;
        const catalog = () => recordCatalog(origin, this.linkRoots?.());
        try {
          const index = message.index;
          if (message.type === 'openTaskLink') {
            if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) return;
            const group = links.groups.find((g) => g.field === message.field);
            const entry = group?.items[index];
            const shown = message.successor ? entry?.successor : entry?.target;
            if (!entry || !shown || !group) return;
            const library = catalog();
            const raw = library.resolve(group.field, entry.value);
            const target = raw && message.successor ? library.successor(raw) : raw;
            if (!target || displayTarget(target)?.identity !== shown.identity)
              throw new Error('This link changed. Refresh the task and try again.');
            await openRecord(target, library);
            return;
          }
          if (!links.writable) return;
          if (typeof index === 'number') {
            await this.writer.changeDecision(origin, visible, index, catalog);
          } else {
            const choice = links.choices.find((c) => c.value === message.value);
            if (!choice) return;
            await this.writer.changeDecision(origin, visible, choice.value, catalog, choice.file);
          }
          if (stillOpen() && TaskDetailProvider.currentPanel)
            await this.openTask(visible.id, { preserveFocus: true });
        } catch (error) {
          if (stillOpen())
            void vscode.window.showErrorMessage(
              error instanceof Error ? error.message : String(error)
            );
        }
        return;
      }
      case 'postQuestion': {
        const panel = TaskDetailProvider.currentPanel;
        const visible = this.displayed;
        if (!panel) return;
        const reply = (error?: string) => {
          if (panel === TaskDetailProvider.currentPanel && origin === this.parser)
            void panel.webview.postMessage({
              type: 'questionResult',
              requestId: message.requestId,
              error,
            });
        };
        if (
          !origin ||
          !visible ||
          !stillOpen() ||
          !message.post ||
          visible.id !== message.taskId ||
          visible.filePath !== message.filePath ||
          questionOwner(visible) !== message.questionOwner ||
          visible.id !== originalId
        ) {
          reply('The task changed. Open the original task before posting.');
          return;
        }
        try {
          await this.writer.postQuestion(origin, visible, message.post);
          reply();
        } catch (error) {
          reply(error instanceof Error ? error.message : String(error));
          return;
        }
        if (stillOpen() && panel === TaskDetailProvider.currentPanel)
          await this.openTask(visible.id, { preserveFocus: true });
        return;
      }
      case 'refresh':
        if (TaskDetailProvider.currentTaskId) {
          await this.openTask(
            TaskDetailProvider.currentTaskRef ?? { taskId: TaskDetailProvider.currentTaskId }
          );
        }
        break;

      case 'openFile':
        if (TaskDetailProvider.currentTaskId && this.parser) {
          const task = await this.getCurrentTaskFromContext();
          if (!stillOpen()) return;
          if (task?.filePath) {
            vscode.commands.executeCommand('vscode.open', taskMarkdownUri(task));
          }
        }
        break;

      case 'openWorkspaceFile': {
        // Shape-check the IPC payload: a compromised or buggy webview could
        // post a non-string / oversized value. Drop it silently rather than
        // letting it coerce via `decodeURIComponent` downstream.
        if (!isValidLinkString(message.relativePath)) break;
        const fragment = message.fragment ?? null;
        if (fragment !== null && !isValidLinkString(fragment)) break;
        await openWorkspaceFile(message.relativePath, fragment, TaskDetailProvider.currentFilePath);
        break;
      }

      case 'openTask':
        if (message.taskId) {
          await this.openTask(message.taskId);
        }
        break;

      case 'filterByLabel':
        if (message.label) {
          vscode.commands.executeCommand('backlog.filterByLabel', message.label);
        }
        break;

      case 'toggleChecklistItem':
        if (
          TaskDetailProvider.currentTaskId &&
          this.parser &&
          message.listType &&
          message.itemId !== undefined
        ) {
          const currentTask = await this.getCurrentTaskFromContext();
          if (!stillOpen()) return;
          if (this.blockReadOnlyMutation(currentTask, 'update checklist items')) break;
          try {
            await this.writer.toggleChecklistItem(
              TaskDetailProvider.currentTaskId,
              message.listType,
              message.itemId,
              this.parser,
              shownChecklistItem(message)
            );
            if (!stillOpen()) return;
            await this.openTask(
              TaskDetailProvider.currentTaskRef ?? { taskId: TaskDetailProvider.currentTaskId },
              { preserveFocus: true }
            );
          } catch (error) {
            vscode.window.showErrorMessage(`Failed to toggle checklist item: ${error}`);
          }
        }
        break;

      case 'updateField':
        if (TaskDetailProvider.currentTaskId && this.parser && message.field) {
          const owner = this.parser;
          const id = TaskDetailProvider.currentTaskId;
          const panel = TaskDetailProvider.currentPanel;
          const hash = TaskDetailProvider.currentFileHash;
          const visible = owner.format?.resolve() === '2.x' ? this.displayed : undefined;
          const active = () =>
            this.parser === owner &&
            TaskDetailProvider.currentTaskId === id &&
            TaskDetailProvider.currentPanel === panel;
          if (message.taskId && message.taskId !== id) break;
          if (
            typeof message.value === 'string' &&
            (typeof message.base === 'string' || message.field === 'title')
          )
            this.unsaved.set(message.field, message.value);
          const task = await this.getCurrentTaskFromContext();
          if (!stillOpen()) return;
          if (!active() || this.blockReadOnlyMutation(task, `update ${message.field}`)) break;
          if (!task?.filePath || !fs.existsSync(task.filePath)) {
            const choice = await vscode.window.showErrorMessage(
              'The task file has been deleted or moved.',
              'Close Panel'
            );
            if (choice === 'Close Panel' && active()) {
              TaskDetailProvider.currentPanel?.dispose();
            }
            return;
          }

          try {
            const updates: Record<string, unknown> = {};
            if (message.field === 'milestone') {
              updates[message.field] = await this.parser.resolveMilestone(message.value as string);
            } else if (message.field === 'priority') {
              const priority = await this.parser.resolvePriorityUpdate(message.value);
              if (priority === undefined) {
                // Not a configured priority (config.yml may have changed): show the stored
                // value and the current choices again rather than an unsaved selection
                if (TaskDetailProvider.currentPanel) {
                  await this.sendTaskData(TaskDetailProvider.currentPanel.webview, task);
                }
                return;
              }
              updates.priority = priority;
            } else {
              updates[message.field] = message.value;
            }
            const oldStatus = visible?.status ?? task.status;
            // A text editor's save carries the text its session started from
            const base = typeof message.base === 'string' ? message.base : undefined;
            const prior = TaskDetailProvider.editSessions.get(message.field);
            const sameSession = prior?.filePath === task.filePath && prior.base === base;
            if (!active()) return;
            const movedId = await this.writer.updateTask(
              id,
              updates,
              owner,
              hash,
              base === undefined
                ? visible
                  ? { visible }
                  : {}
                : {
                    ...(visible ? { visible } : {}),
                    editSessions: {
                      [message.field]: {
                        base,
                        written: sameSession ? prior.written : undefined,
                      },
                    },
                  }
            );
            if (active() && this.unsaved.get(message.field) === message.value)
              this.unsaved.delete(message.field);
            if (base !== undefined && active()) {
              TaskDetailProvider.editSessions.set(message.field, {
                filePath: task.filePath,
                base,
                written: String(message.value),
              });
            }
            // Run status change callback if status was updated
            if (message.field === 'status') {
              const config = await owner.getConfig();
              const backlogPath = path.dirname(path.dirname(task.filePath));
              // The callback as YAML reads it, so quoting inside the command survives
              await StatusCallbackRunner.run(
                backlogPath,
                task.onStatusChange,
                config.on_status_change,
                {
                  taskId: movedId || task.id,
                  oldStatus,
                  newStatus: String(message.value),
                  taskTitle: task.title,
                },
                owner.getProjectRoot?.()
              );
            }
            if (!active()) return;
            if (movedId) {
              await this.openTask(movedId, { preserveFocus: true });
              return;
            }
            // Update stored hash after successful write
            const newContent = fs.readFileSync(task.filePath, 'utf-8');
            TaskDetailProvider.currentFileHash = computeContentHash(newContent);
            await this.openTask(
              TaskDetailProvider.currentTaskRef ?? { taskId: TaskDetailProvider.currentTaskId },
              { preserveFocus: true }
            );
          } catch (error) {
            if (!active()) return;
            if ((message.field === 'status' || message.field === 'assignee') && task.fileRevision) {
              if (!(error instanceof TaskChangeCancelled))
                vscode.window.showErrorMessage('Failed to update task: ' + String(error));
              if (task.id === TaskDetailProvider.currentTaskId)
                await this.openTask(task.id, { preserveFocus: true });
            } else if (error instanceof FileConflictError) {
              await this.handleConflict(message.field, message.value);
            } else {
              vscode.window.showErrorMessage(`Failed to update task: ${error}`);
              // The checklist editor drew the refused edit (and remembers a rename for its next
              // toggle): show the file as it is. A text editor keeps what the user typed
              const checklist =
                message.field === 'acceptanceCriteria' || message.field === 'definitionOfDone';
              if (checklist && TaskDetailProvider.currentPanel) {
                await this.sendTaskData(TaskDetailProvider.currentPanel.webview, task);
              }
            }
          }
        }
        break;

      case 'promoteDraft': {
        if (message.taskId && message.taskId !== originalId) return;
        if (!TaskDetailProvider.currentTaskId || !this.parser) break;
        const task = await this.getCurrentTaskFromContext();
        if (!stillOpen()) return;
        if (this.blockReadOnlyMutation(task, 'promote this draft')) break;

        try {
          const newTaskId = await this.writer.promoteDraft(
            TaskDetailProvider.currentTaskId,
            this.parser,
            undefined,
            { expected: this.displayed ?? task }
          );
          if (!stillOpen()) return;
          vscode.window.showInformationMessage(`Draft promoted to task: ${newTaskId}`);
          await this.openTask(newTaskId);
        } catch (error) {
          if (!(error instanceof TaskChangeCancelled))
            vscode.window.showErrorMessage(`Failed to promote draft: ${error}`);
        }
        break;
      }

      case 'demoteTask': {
        if (message.taskId && message.taskId !== originalId) return;
        if (!TaskDetailProvider.currentTaskId || !this.parser) break;
        const taskToDemote = await this.getCurrentTaskFromContext();
        if (!stillOpen()) return;
        if (this.blockReadOnlyMutation(taskToDemote, 'demote this task')) break;

        try {
          const newDraftId = await this.writer.demoteTask(
            TaskDetailProvider.currentTaskId,
            this.parser,
            this.displayed ?? taskToDemote
          );
          if (!stillOpen()) return;
          vscode.window.showInformationMessage(`Task demoted to draft: ${newDraftId}`);
          await this.openTask(newDraftId);
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to demote task: ${error}`);
        }
        break;
      }

      case 'discardDraft': {
        if (message.taskId && message.taskId !== originalId) return;
        if (!TaskDetailProvider.currentTaskId || !this.parser) break;
        const owner = this.parser;

        const draftTask =
          this.displayed?.id === TaskDetailProvider.currentTaskId
            ? this.displayed
            : await this.getCurrentTaskFromContext();
        if (this.blockReadOnlyMutation(draftTask, 'discard this draft')) break;
        if (draftTask?.folder !== 'drafts' || this.parser !== owner) break;

        const discardConfirmation = await vscode.window.showWarningMessage(
          `Discard draft "${draftTask.title}"? This will permanently delete the file.`,
          { modal: true },
          'Discard'
        );

        if (
          discardConfirmation === 'Discard' &&
          this.parser === owner &&
          TaskDetailProvider.currentTaskId === draftTask.id
        ) {
          try {
            if (draftTask.fileRevision)
              await this.writer.discardDraft(draftTask.filePath, owner, draftTask);
            else this.writer.discardDraft(draftTask.filePath, owner);
            if (!stillOpen()) return;
            vscode.window.showInformationMessage('Draft discarded');
            TaskDetailProvider.currentPanel?.dispose();
          } catch (error) {
            vscode.window.showErrorMessage(`Failed to discard draft: ${error}`);
          }
        }
        break;
      }

      case 'archiveTask': {
        if (!TaskDetailProvider.currentTaskId || !this.parser) break;
        const parser = this.parser;
        const id = TaskDetailProvider.currentTaskId;
        if (message.taskId && message.taskId !== id) break;
        const task =
          this.displayed?.id === id ? this.displayed : await this.getCurrentTaskFromContext();
        if (parser.format?.resolve() === '2.x' && !task?.fileRevision) break;
        if (!task || this.parser !== parser || TaskDetailProvider.currentTaskId !== id) break;
        if (this.blockReadOnlyMutation(task, 'archive this task')) break;

        try {
          const destination = task.fileRevision
            ? await this.writer.archiveTask(id, parser, task)
            : await this.writer.archiveTask(id, parser);
          if (this.parser !== parser || TaskDetailProvider.currentTaskId !== id) break;
          const completed = destination && path.basename(path.dirname(destination)) === 'completed';
          vscode.window.showInformationMessage(
            completed ? 'Moved ' + id + ' to Completed.' : 'Task ' + id + ' archived'
          );
          TaskDetailProvider.currentPanel?.dispose();
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to archive task: ${error}`);
        }
        break;
      }

      case 'restoreTask': {
        if (!TaskDetailProvider.currentTaskId || !this.parser) break;
        const parser = this.parser;
        const id = TaskDetailProvider.currentTaskId;
        if (message.taskId && message.taskId !== id) break;
        const task =
          this.displayed?.id === id ? this.displayed : await this.getCurrentTaskFromContext();
        if (parser.format?.resolve() === '2.x' && !task?.fileRevision) break;
        if (!task || this.parser !== parser || TaskDetailProvider.currentTaskId !== id) break;
        if (this.blockReadOnlyMutation(task, 'restore this task')) break;

        try {
          if (task.fileRevision) await this.writer.restoreArchivedTask(id, parser, task);
          else await this.writer.restoreArchivedTask(id, parser);
          if (this.parser !== parser || TaskDetailProvider.currentTaskId !== id) break;
          vscode.window.showInformationMessage(`Task ${TaskDetailProvider.currentTaskId} restored`);
          TaskDetailProvider.currentPanel?.dispose();
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to restore task: ${error}`);
        }
        break;
      }

      case 'deleteTask': {
        if (!TaskDetailProvider.currentTaskId || !this.parser) break;

        const parser = this.parser;
        const id = TaskDetailProvider.currentTaskId;
        if (message.taskId && message.taskId !== id) break;
        const task =
          this.displayed?.id === id ? this.displayed : await this.getCurrentTaskFromContext();
        if (parser.format?.resolve() === '2.x' && !task?.fileRevision) break;
        const current = () => this.parser === parser && TaskDetailProvider.currentTaskId === id;
        if (!task || !current() || this.blockReadOnlyMutation(task, 'delete this task')) break;
        try {
          if ((await confirmDeletion(task, parser, this.writer, current)) && current()) {
            vscode.window.showInformationMessage('Task ' + id + ' deleted');
            TaskDetailProvider.currentPanel?.dispose();
          }
        } catch (error) {
          vscode.window.showErrorMessage('Failed to delete task. ' + error);
        }
        break;
      }

      case 'createSubtask': {
        if (!message.parentTaskId || !this.parser) break;
        const parentTask =
          TaskDetailProvider.currentTaskRef &&
          TaskDetailProvider.currentTaskRef.taskId === message.parentTaskId
            ? await this.resolveTaskForOpen(TaskDetailProvider.currentTaskRef)
            : await this.parser.getTask(message.parentTaskId);
        if (!stillOpen()) return;
        if (this.blockReadOnlyMutation(parentTask, 'create a subtask')) break;

        try {
          const backlogPath =
            this.backlogPath ?? path.dirname(path.dirname(parentTask?.filePath || ''));
          if (!backlogPath) break;

          const result = await this.writer.createSubtask(
            message.parentTaskId,
            backlogPath,
            this.parser
          );
          if (!stillOpen()) return;

          // Open the new subtask in the detail panel
          await this.openTask(result.id);
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to create subtask: ${error}`);
        }
        break;
      }

      case 'createMilestone': {
        if (!this.parser) break;
        const currentTask = await this.getCurrentTaskFromContext();
        if (!stillOpen()) return;
        if (this.blockReadOnlyMutation(currentTask, 'create a milestone')) break;

        const backlogPath =
          this.backlogPath ??
          (currentTask?.filePath
            ? this.resolveBacklogPathFromTaskPath(currentTask.filePath)
            : undefined);
        if (!backlogPath) {
          vscode.window.showErrorMessage('Unable to resolve backlog path for milestone creation.');
          break;
        }

        const providedTitle = message.milestoneTitle?.trim();
        const milestoneTitle =
          providedTitle ||
          (
            await vscode.window.showInputBox({
              prompt: 'Enter milestone title',
              placeHolder: 'e.g., v1.0 Launch',
              ignoreFocusOut: true,
            })
          )?.trim();

        if (!milestoneTitle || !stillOpen()) {
          break;
        }

        try {
          const created = await this.writer.createMilestone(
            backlogPath,
            milestoneTitle,
            undefined,
            this.parser
          );

          if (!stillOpen()) return;
          this.parser.invalidateMilestoneCache();

          if (TaskDetailProvider.currentTaskId && currentTask?.filePath) {
            await this.writer.updateTask(
              TaskDetailProvider.currentTaskId,
              { milestone: created.id },
              this.parser,
              TaskDetailProvider.currentFileHash
            );
            if (!stillOpen()) return;
            const newContent = fs.readFileSync(currentTask.filePath, 'utf-8');
            TaskDetailProvider.currentFileHash = computeContentHash(newContent);
          }

          await this.openTask(
            TaskDetailProvider.currentTaskRef ?? {
              taskId: TaskDetailProvider.currentTaskId ?? (currentTask?.id || ''),
            },
            { preserveFocus: true }
          );
          vscode.window.showInformationMessage(`Created milestone "${created.name}"`);
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to create milestone: ${error}`);
        }
        break;
      }

      case 'addBlockedByLink': {
        if (!message.taskId || !this.parser || !TaskDetailProvider.currentTaskId) break;
        const currentTask = await this.getCurrentTaskFromContext();
        if (!stillOpen()) return;
        if (this.blockReadOnlyMutation(currentTask, 'add blocked-by links')) break;
        if (!currentTask) break;
        if (message.taskId === currentTask.id) {
          vscode.window.showErrorMessage('A task cannot be blocked by itself.');
          break;
        }

        const localTasks = await this.parser.getTasks();
        if (!stillOpen()) return;
        const linkedTask = localTasks.find((task) => task.id === message.taskId);
        if (!linkedTask) {
          vscode.window.showErrorMessage(`Cannot link task ${message.taskId}: task not found.`);
          break;
        }

        if (currentTask.dependencies.includes(message.taskId)) break;

        try {
          await this.writer.updateTask(
            currentTask.id,
            { dependencies: [...currentTask.dependencies, message.taskId] },
            this.parser,
            TaskDetailProvider.currentFileHash
          );
          if (!stillOpen()) return;
          if (currentTask.filePath && fs.existsSync(currentTask.filePath)) {
            const newContent = fs.readFileSync(currentTask.filePath, 'utf-8');
            TaskDetailProvider.currentFileHash = computeContentHash(newContent);
          }
          await this.openTask(
            TaskDetailProvider.currentTaskRef ?? { taskId: TaskDetailProvider.currentTaskId },
            { preserveFocus: true }
          );
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to link dependency: ${error}`);
        }
        break;
      }

      case 'addBlocksLink': {
        if (!message.taskId || !this.parser || !TaskDetailProvider.currentTaskId) break;
        const currentTask = await this.getCurrentTaskFromContext();
        if (!stillOpen()) return;
        if (this.blockReadOnlyMutation(currentTask, 'add blocks links')) break;
        if (!currentTask) break;
        if (message.taskId === currentTask.id) {
          vscode.window.showErrorMessage('A task cannot block itself.');
          break;
        }

        const localTasks = await this.parser.getTasks();
        if (!stillOpen()) return;
        const targetTask = localTasks.find((task) => task.id === message.taskId);
        if (!targetTask) {
          vscode.window.showErrorMessage(`Cannot link task ${message.taskId}: task not found.`);
          break;
        }
        if (this.blockReadOnlyMutation(targetTask, 'add blocks links')) break;

        if (targetTask.dependencies.includes(currentTask.id)) break;

        try {
          await this.writer.updateTask(
            targetTask.id,
            { dependencies: [...targetTask.dependencies, currentTask.id] },
            this.parser
          );
          if (!stillOpen()) return;
          await this.openTask(
            TaskDetailProvider.currentTaskRef ?? { taskId: TaskDetailProvider.currentTaskId },
            { preserveFocus: true }
          );
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to update blocked task: ${error}`);
        }
        break;
      }

      case 'removeBlockedByLink': {
        if (!message.taskId || !this.parser || !TaskDetailProvider.currentTaskId) break;
        const currentTask = await this.getCurrentTaskFromContext();
        if (!stillOpen()) return;
        if (this.blockReadOnlyMutation(currentTask, 'remove blocked-by links')) break;
        if (!currentTask) break;

        if (!currentTask.dependencies.includes(message.taskId)) break;

        try {
          await this.writer.updateTask(
            currentTask.id,
            { dependencies: currentTask.dependencies.filter((dep) => dep !== message.taskId) },
            this.parser,
            TaskDetailProvider.currentFileHash
          );
          if (!stillOpen()) return;
          if (currentTask.filePath && fs.existsSync(currentTask.filePath)) {
            const newContent = fs.readFileSync(currentTask.filePath, 'utf-8');
            TaskDetailProvider.currentFileHash = computeContentHash(newContent);
          }
          await this.openTask(
            TaskDetailProvider.currentTaskRef ?? { taskId: TaskDetailProvider.currentTaskId },
            { preserveFocus: true }
          );
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to remove dependency: ${error}`);
        }
        break;
      }

      case 'removeBlocksLink': {
        if (!message.taskId || !this.parser || !TaskDetailProvider.currentTaskId) break;
        const currentTask = await this.getCurrentTaskFromContext();
        if (!stillOpen()) return;
        if (this.blockReadOnlyMutation(currentTask, 'remove blocks links')) break;
        if (!currentTask) break;

        const localTasks = await this.parser.getTasks();
        if (!stillOpen()) return;
        const targetTask = localTasks.find((task) => task.id === message.taskId);
        if (!targetTask) break;
        if (this.blockReadOnlyMutation(targetTask, 'remove blocks links')) break;

        if (!targetTask.dependencies.includes(currentTask.id)) break;

        try {
          await this.writer.updateTask(
            targetTask.id,
            { dependencies: targetTask.dependencies.filter((dep) => dep !== currentTask.id) },
            this.parser
          );
          if (!stillOpen()) return;
          await this.openTask(
            TaskDetailProvider.currentTaskRef ?? { taskId: TaskDetailProvider.currentTaskId },
            { preserveFocus: true }
          );
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to update blocked task: ${error}`);
        }
        break;
      }
    }
  }

  /**
   * Handle file conflict when saving changes
   */
  private async handleConflict(field: string, value: unknown): Promise<void> {
    const originalId = TaskDetailProvider.currentTaskId;
    const owner = this.parser;
    const choice = await vscode.window.showWarningMessage(
      'This file has been modified externally since you opened it.',
      { modal: true },
      'Reload from Disk',
      'Overwrite Anyway',
      'View Diff'
    );

    const taskId = TaskDetailProvider.currentTaskId;
    if (!taskId || !this.parser || owner !== this.parser || originalId !== taskId) return;
    const task = await this.parser.getTask(taskId);
    if (owner !== this.parser || taskId !== TaskDetailProvider.currentTaskId) return;

    switch (choice) {
      case 'Reload from Disk':
        this.unsaved.delete(field);
        await this.openTask(taskId);
        break;

      case 'Overwrite Anyway': {
        try {
          const updates: Record<string, unknown> = {};
          updates[field] = value;
          await this.writer.updateTask(taskId, updates, this.parser);
          if (owner !== this.parser || taskId !== TaskDetailProvider.currentTaskId) return;
          this.unsaved.delete(field);
          if (task?.filePath && fs.existsSync(task.filePath)) {
            const newContent = fs.readFileSync(task.filePath, 'utf-8');
            TaskDetailProvider.currentFileHash = computeContentHash(newContent);
          }
          await this.openTask(taskId);
        } catch (error) {
          vscode.window.showErrorMessage(`Failed to overwrite task: ${error}`);
        }
        break;
      }

      case 'View Diff':
        if (task?.filePath) {
          await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(task.filePath));
        }
        break;
    }
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  private blockReadOnlyMutation(task: Task | undefined, action: string): boolean {
    if (!task || !isReadOnlyTask(task)) return false;
    vscode.window.showErrorMessage(
      `Cannot ${action}: ${task.id} is read-only from ${getReadOnlyTaskContext(task)}.`
    );
    return true;
  }

  private resolveBacklogPathFromTaskPath(taskFilePath: string): string | undefined {
    let currentDir = path.dirname(taskFilePath);
    while (true) {
      if (path.basename(currentDir) === 'backlog') {
        return currentDir;
      }
      const parent = path.dirname(currentDir);
      if (parent === currentDir) {
        return undefined;
      }
      currentDir = parent;
    }
  }

  private async getCurrentTaskFromContext(): Promise<Task | undefined> {
    if (!this.parser || !TaskDetailProvider.currentTaskId) {
      return undefined;
    }
    if (TaskDetailProvider.currentTaskRef) {
      return this.resolveTaskForOpen(TaskDetailProvider.currentTaskRef);
    }
    return this.parser.getTask(TaskDetailProvider.currentTaskId);
  }
}
