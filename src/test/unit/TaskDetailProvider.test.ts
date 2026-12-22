import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest';
import { getPriorityOptions } from '../../core/priorityConfig';
import * as vscode from 'vscode';
import * as fs from 'fs';
import { TaskDetailProvider } from '../../providers/TaskDetailProvider';
import { BacklogParser } from '../../core/BacklogParser';

// vscode mock is provided via vitest.config.mts alias

// Mock fs module
vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  unlinkSync: vi.fn(),
}));

// Mock BacklogWriter
const mockWriter = {
  discardDraft: vi.fn(),
  updateTask: vi.fn().mockResolvedValue(undefined),
  toggleChecklistItem: vi.fn().mockResolvedValue(undefined),
  promoteDraft: vi.fn().mockResolvedValue(undefined),
  archiveTask: vi.fn().mockResolvedValue(undefined),
  restoreArchivedTask: vi.fn().mockResolvedValue('/fake/backlog/tasks/task-5.md'),
  deleteTask: vi.fn().mockResolvedValue(undefined),
  createMilestone: vi.fn().mockResolvedValue({ id: 'm-2', name: 'Launch' }),
  createSubtask: vi
    .fn()
    .mockResolvedValue({ id: 'TASK-99', filePath: '/fake/backlog/tasks/task-99.md' }),
};
vi.mock('../../core/BacklogWriter', () => ({
  BacklogWriter: vi.fn(function () {
    return mockWriter;
  }),
  computeContentHash: vi.fn(() => 'mock-hash'),
  FileConflictError: class FileConflictError extends Error {},
}));

describe('TaskDetailProvider', () => {
  let extensionUri: vscode.Uri;
  let mockParser: BacklogParser;
  let mockPanel: Partial<vscode.WebviewPanel>;
  let mockWebview: Partial<vscode.Webview>;

  beforeEach(() => {
    extensionUri = vscode.Uri.file('/test/extension');

    mockWebview = {
      html: '',
      asWebviewUri: vi.fn((uri) => uri),
      onDidReceiveMessage: vi.fn(),
      postMessage: vi.fn().mockResolvedValue(true),
      cspSource: 'test-csp',
    };

    mockPanel = {
      webview: mockWebview as vscode.Webview,
      reveal: vi.fn(),
      title: '',
      visible: true,
      dispose: vi.fn(),
      onDidDispose: vi.fn((callback: () => void) => {
        // Store callback for later invocation in tests
        (mockPanel as { _disposeCallback?: () => void })._disposeCallback = callback;
        return { dispose: vi.fn() };
      }),
      onDidChangeViewState: vi.fn(() => {
        return { dispose: vi.fn() };
      }),
    };

    (vscode.window.createWebviewPanel as Mock).mockReturnValue(mockPanel);

    mockParser = {
      getTask: vi.fn(),
      getTasksWithCrossBranch: vi.fn().mockResolvedValue([]),
      getStatuses: vi.fn().mockResolvedValue(['To Do', 'In Progress', 'Done']),
      getPriorityOptions: vi.fn().mockResolvedValue(getPriorityOptions()),
      resolvePriorityUpdate: BacklogParser.prototype.resolvePriorityUpdate,
      getBacklogPath: vi.fn().mockReturnValue('/test/backlog'),
      getUniqueLabels: vi.fn().mockResolvedValue([]),
      getUniqueAssignees: vi.fn().mockResolvedValue([]),
      getMilestones: vi.fn().mockResolvedValue([]),
      getTasks: vi.fn().mockResolvedValue([]),
      getBlockedByThisTask: vi.fn().mockResolvedValue([]),
      getCompletedTasks: vi.fn().mockResolvedValue([]),
      getArchivedTasks: vi.fn().mockResolvedValue([]),
      resolveMilestone: vi.fn().mockImplementation(async (raw: string) => {
        const normalized = String(raw || '').trim();
        if (!normalized) return undefined;
        const milestones = await mockParser.getMilestones();
        const inputKey = normalized.toLowerCase();
        const idMatch = milestones.find(
          (m: { id: string }) => m.id.trim().toLowerCase() === inputKey
        );
        if (idMatch) return idMatch.id;
        const titleMatches = milestones.filter(
          (m: { name: string }) => m.name.trim().toLowerCase() === inputKey
        );
        if (titleMatches.length === 1) return titleMatches[0].id;
        return normalized;
      }),
      invalidateMilestoneCache: vi.fn(),
    } as unknown as BacklogParser;

    // Reset fs mocks
    (fs.existsSync as Mock).mockReturnValue(true);
    (fs.readFileSync as Mock).mockReturnValue('# Test Task\nContent');

    // Reset writer mocks
    mockWriter.updateTask.mockResolvedValue(undefined);
    mockWriter.toggleChecklistItem.mockResolvedValue(undefined);
    mockWriter.promoteDraft.mockResolvedValue(undefined);
    mockWriter.archiveTask.mockResolvedValue(undefined);
    mockWriter.restoreArchivedTask.mockResolvedValue('/fake/backlog/tasks/task-5.md');
    mockWriter.deleteTask.mockResolvedValue(undefined);
    mockWriter.createMilestone.mockResolvedValue({ id: 'm-2', name: 'Launch' });
    mockWriter.createSubtask.mockResolvedValue({
      id: 'TASK-99',
      filePath: '/fake/backlog/tasks/task-99.md',
    });

    // Clear static state between tests
    TaskDetailProvider['currentPanel'] = undefined;
    TaskDetailProvider['currentTaskId'] = undefined;
    TaskDetailProvider['currentTaskRef'] = undefined;
    TaskDetailProvider['currentFileHash'] = undefined;
    TaskDetailProvider['currentFilePath'] = undefined;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('keeps a pending field edit from following the panel to a new task', async () => {
    const provider = new TaskDetailProvider(extensionUri, mockParser);
    TaskDetailProvider['currentTaskId'] = 'TASK-1';
    vi.mocked(mockParser.getTask).mockImplementationOnce(async () => {
      TaskDetailProvider['currentTaskId'] = 'TASK-2';
      return { id: 'TASK-1', title: 'First', filePath: '/test/backlog/tasks/task-1.md' } as never;
    });
    await provider['handleMessage']({ type: 'updateField', field: 'assignee', value: ['@alice'] });
    expect(mockWriter.updateTask).not.toHaveBeenCalled();
  });

  it('ignores actions for the old draft during a failed switch', async () => {
    const provider = new TaskDetailProvider(extensionUri, mockParser);
    TaskDetailProvider['currentTaskId'] = 'DRAFT-2';
    for (const type of ['promoteDraft', 'discardDraft']) {
      await provider['handleMessage']({ type, taskId: 'DRAFT-1' });
    }
    expect(mockParser.getTask).not.toHaveBeenCalled();
    expect(mockWriter.promoteDraft).not.toHaveBeenCalled();
    expect(mockWriter.discardDraft).not.toHaveBeenCalled();
  });

  describe('onFileChanged', () => {
    it('should ignore events when no panel is open', () => {
      const provider = new TaskDetailProvider(extensionUri, mockParser);
      const uri = vscode.Uri.file('/test/backlog/tasks/task-1.md');

      // No panel is open - should not throw or call anything
      TaskDetailProvider.onFileChanged(uri, provider);

      expect(mockParser.getTask).not.toHaveBeenCalled();
    });

    it('should ignore events when no task ID is set', async () => {
      const provider = new TaskDetailProvider(extensionUri, mockParser);
      const uri = vscode.Uri.file('/test/backlog/tasks/task-1.md');

      // Set panel but not task ID
      TaskDetailProvider['currentPanel'] = mockPanel as vscode.WebviewPanel;
      TaskDetailProvider['currentTaskId'] = undefined;

      TaskDetailProvider.onFileChanged(uri, provider);

      expect(mockParser.getTask).not.toHaveBeenCalled();
    });

    it('should ignore events when no file path is tracked', async () => {
      const provider = new TaskDetailProvider(extensionUri, mockParser);
      const uri = vscode.Uri.file('/test/backlog/tasks/task-1.md');

      // Set panel and task ID but not file path
      TaskDetailProvider['currentPanel'] = mockPanel as vscode.WebviewPanel;
      TaskDetailProvider['currentTaskId'] = 'TASK-1';
      TaskDetailProvider['currentFilePath'] = undefined;

      TaskDetailProvider.onFileChanged(uri, provider);

      expect(mockParser.getTask).not.toHaveBeenCalled();
    });

    it('should ignore events for non-matching files', async () => {
      const provider = new TaskDetailProvider(extensionUri, mockParser);
      const uri = vscode.Uri.file('/test/backlog/tasks/task-2.md');

      // Set up state for task-1, but file change is for task-2
      TaskDetailProvider['currentPanel'] = mockPanel as vscode.WebviewPanel;
      TaskDetailProvider['currentTaskId'] = 'TASK-1';
      TaskDetailProvider['currentFilePath'] = '/test/backlog/tasks/task-1.md';

      TaskDetailProvider.onFileChanged(uri, provider);

      expect(mockParser.getTask).not.toHaveBeenCalled();
    });

    it('should refresh view when matching file changes', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';
      const uri = vscode.Uri.file(filePath);

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Test Task',
        description: 'Description',
        status: 'To Do',
        priority: undefined,
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: filePath,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      // Set up state as if task-1 is currently displayed
      TaskDetailProvider['currentPanel'] = mockPanel as vscode.WebviewPanel;
      TaskDetailProvider['currentTaskId'] = 'TASK-1';
      TaskDetailProvider['currentFilePath'] = filePath;

      TaskDetailProvider.onFileChanged(uri, provider);

      // Should trigger a refresh by calling getTask
      expect(mockParser.getTask).toHaveBeenCalledWith('TASK-1');
    });

    it('should show warning and close panel when file is deleted', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';
      const uri = vscode.Uri.file(filePath);

      // File no longer exists
      (fs.existsSync as Mock).mockReturnValue(false);

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      // Set up state as if task-1 is currently displayed
      TaskDetailProvider['currentPanel'] = mockPanel as vscode.WebviewPanel;
      TaskDetailProvider['currentTaskId'] = 'TASK-1';
      TaskDetailProvider['currentFilePath'] = filePath;

      TaskDetailProvider.onFileChanged(uri, provider);

      expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
        expect.stringContaining('deleted')
      );
      expect(mockPanel.dispose).toHaveBeenCalled();
    });
  });

  describe('openTask', () => {
    it('delivers the latest question requested during mount only on the initial refresh', async () => {
      const task = {
        id: 'TASK-1',
        title: 'Example',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
        questions: [{ index: 1, createdDate: '2026-12-22T12:00:00Z', body: 'What?' }],
      };
      (mockParser.getTask as Mock).mockResolvedValue(task);
      (mockParser.getTasks as Mock).mockResolvedValue([task]);
      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      await provider.openTask('TASK-1', { questionIndex: 1 });
      const receive = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      const sent = mockWebview.postMessage as Mock;
      sent.mockClear();
      await receive({ type: 'refresh' });
      expect(sent.mock.lastCall?.[0].data.focusQuestion).toBe(1);
      await receive({ type: 'refresh' });
      expect(sent.mock.lastCall?.[0].data.focusQuestion).toBeUndefined();
    });
    it('should set currentFilePath when opening a task', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Test Task',
        description: 'Description',
        status: 'To Do',
        priority: undefined,
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: filePath,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      await provider.openTask('TASK-1');

      expect(TaskDetailProvider['currentFilePath']).toBe(filePath);
    });

    it('honors viewColumn and preserveFocus when creating the first panel', async () => {
      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Test Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      await provider.openTask('TASK-1', {
        preserveFocus: true,
        viewColumn: vscode.ViewColumn.Active,
      });

      // The create path must pass the column + preserveFocus through (not a bare
      // ViewColumn), so the first open keeps focus on the originating board.
      expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
        'backlog.taskDetail',
        expect.any(String),
        { viewColumn: vscode.ViewColumn.Active, preserveFocus: true },
        expect.objectContaining({ enableScripts: true })
      );
    });

    it('should clear currentFilePath when task has no file path', async () => {
      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Test Task',
        description: 'Description',
        status: 'To Do',
        priority: undefined,
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: undefined,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      await provider.openTask('TASK-1');

      expect(TaskDetailProvider['currentFilePath']).toBeUndefined();
    });

    it('waits for the acknowledged save before replacing a project', async () => {
      TaskDetailProvider['currentPanel'] = mockPanel as vscode.WebviewPanel;
      const provider = new TaskDetailProvider(extensionUri, mockParser);
      const ack = new vscode.EventEmitter();
      vi.mocked(mockWebview.onDidReceiveMessage!).mockImplementation(ack.event);
      const done = vi.fn();
      let release!: () => void;
      provider['saves'].add(
        new Promise((resolve) => {
          release = resolve;
        })
      );
      const pending = provider.flushPendingEdits().then(done);
      expect(mockWebview.postMessage).toHaveBeenCalledWith({ type: 'flushEdits', requestId: 1 });
      ack.fire({ type: 'editsFlushed', requestId: 1 });
      await Promise.resolve();
      expect(done).not.toHaveBeenCalled();
      release();
      await pending;
      expect(done).toHaveBeenCalledOnce();
      ack.dispose();
    });

    it('should clear currentFilePath on panel dispose', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Test Task',
        description: 'Description',
        status: 'To Do',
        priority: undefined,
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: filePath,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      await provider.openTask('TASK-1');
      expect(TaskDetailProvider['currentFilePath']).toBe(filePath);

      // Simulate panel disposal
      const disposeCallback = (mockPanel as { _disposeCallback?: () => void })._disposeCallback;
      if (disposeCallback) {
        disposeCallback();
      }

      expect(TaskDetailProvider['currentFilePath']).toBeUndefined();
    });

    it('should resolve cross-branch task by filePath when opening with source metadata', async () => {
      const localPath = '/test/backlog/tasks/task-1.md';
      const branchPath = '/test/.backlog/branches/feature-x/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Local Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: localPath,
        source: 'local',
      });
      (mockParser.getTasksWithCrossBranch as Mock).mockResolvedValue([
        {
          id: 'TASK-1',
          title: 'Local Task',
          status: 'To Do',
          labels: [],
          assignee: [],
          dependencies: [],
          acceptanceCriteria: [],
          definitionOfDone: [],
          filePath: localPath,
          source: 'local',
        },
        {
          id: 'TASK-1',
          title: 'Branch Task',
          status: 'In Progress',
          labels: [],
          assignee: [],
          dependencies: [],
          acceptanceCriteria: [],
          definitionOfDone: [],
          filePath: branchPath,
          source: 'local-branch',
          branch: 'feature/x',
        },
      ]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask({
        taskId: 'TASK-1',
        filePath: branchPath,
        source: 'local-branch',
        branch: 'feature/x',
      });

      expect(TaskDetailProvider['currentFilePath']).toBe(branchPath);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.task.title).toBe('Branch Task');
    });

    it('should keep local resolution when metadata matches the local file', async () => {
      const localPath = '/test/backlog/tasks/task-1.md';
      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Local Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: localPath,
        source: 'local',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask({
        taskId: 'TASK-1',
        filePath: localPath,
        source: 'local',
      });

      expect(mockParser.getTasksWithCrossBranch).not.toHaveBeenCalled();
      expect(TaskDetailProvider['currentFilePath']).toBe(localPath);
    });
  });

  describe('sendTaskData isDraft', () => {
    it('should set isDraft: true when task folder is drafts', async () => {
      const filePath = '/test/backlog/drafts/draft-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'DRAFT-1',
        title: 'Draft Task',
        description: 'Description',
        status: 'Draft',
        priority: undefined,
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: filePath,
        folder: 'drafts',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      await provider.openTask('DRAFT-1');

      // Wait for setTimeout in openTask
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.isDraft).toBe(true);
    });

    it('should set isDraft: false when task folder is tasks', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Regular Task',
        description: 'Description',
        status: 'To Do',
        priority: undefined,
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: filePath,
        folder: 'tasks',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      await provider.openTask('TASK-1');

      // Wait for setTimeout in openTask
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.isDraft).toBe(false);
    });
  });

  describe('sendTaskData subtask info', () => {
    it('sends milestone options as id/label pairs and keeps unknown task milestone as fallback option', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';
      const task = {
        id: 'TASK-1',
        title: 'Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
        milestone: 'custom-milestone',
      };

      (mockParser.getTask as Mock).mockResolvedValue(task);
      (mockParser.getTasks as Mock).mockResolvedValue([task]);
      (mockParser.getMilestones as Mock).mockResolvedValue([{ id: 'm-1', name: 'Launch' }]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.milestones).toEqual([
        { id: 'm-1', label: 'Launch' },
        { id: 'custom-milestone', label: 'custom-milestone' },
      ]);
    });

    it('should include parentTask when task has parentTaskId', async () => {
      const filePath = '/test/backlog/tasks/task-2.1.md';

      (mockParser.getTask as Mock).mockImplementation(async (id: string) => {
        if (id === 'TASK-2.1') {
          return {
            id: 'TASK-2.1',
            title: 'Subtask',
            status: 'To Do',
            labels: [],
            assignee: [],
            dependencies: [],
            acceptanceCriteria: [],
            definitionOfDone: [],
            filePath,
            parentTaskId: 'TASK-2',
          };
        }
        if (id === 'TASK-2') {
          return {
            id: 'TASK-2',
            title: 'Parent Task',
            status: 'In Progress',
            labels: [],
            assignee: [],
            dependencies: [],
            acceptanceCriteria: [],
            definitionOfDone: [],
            filePath: '/test/backlog/tasks/task-2.md',
          };
        }
        return undefined;
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-2.1');

      // Wait for setTimeout
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.parentTask).toEqual({
        id: 'TASK-2',
        title: 'Parent Task',
      });
    });

    it('should resolve parentTask from cross-branch context for read-only subtasks', async () => {
      const childPath = '/test/.backlog/branches/feature/backlog/tasks/task-2.1.md';
      const parentPath = '/test/.backlog/branches/feature/backlog/tasks/task-2.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-2.1',
        title: 'Remote Subtask',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: childPath,
        source: 'local-branch',
        branch: 'feature/x',
        parentTaskId: 'TASK-2',
      });
      (mockParser.getTasks as Mock).mockResolvedValue([]);
      (mockParser.getTasksWithCrossBranch as Mock).mockResolvedValue([
        {
          id: 'TASK-2',
          title: 'Remote Parent',
          status: 'In Progress',
          labels: [],
          assignee: [],
          dependencies: [],
          acceptanceCriteria: [],
          definitionOfDone: [],
          filePath: parentPath,
          source: 'local-branch',
          branch: 'feature/x',
        },
        {
          id: 'TASK-2.1',
          title: 'Remote Subtask',
          status: 'To Do',
          labels: [],
          assignee: [],
          dependencies: [],
          acceptanceCriteria: [],
          definitionOfDone: [],
          filePath: childPath,
          source: 'local-branch',
          branch: 'feature/x',
          parentTaskId: 'TASK-2',
        },
      ]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask({
        taskId: 'TASK-2.1',
        filePath: childPath,
        source: 'local-branch',
        branch: 'feature/x',
      });

      await new Promise((resolve) => setTimeout(resolve, 150));
      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.parentTask).toEqual({
        id: 'TASK-2',
        title: 'Remote Parent',
      });
    });

    it('should include subtaskSummaries when task has subtask children', async () => {
      const filePath = '/test/backlog/tasks/task-3.md';

      (mockParser.getTask as Mock).mockImplementation(async (id: string) => {
        if (id === 'TASK-3') {
          return {
            id: 'TASK-3',
            title: 'Parent',
            status: 'In Progress',
            labels: [],
            assignee: [],
            dependencies: [],
            acceptanceCriteria: [],
            definitionOfDone: [],
            filePath,
          };
        }
        return undefined;
      });

      // getTasks returns parent + children
      (mockParser.getTasks as Mock).mockResolvedValue([
        {
          id: 'TASK-3',
          title: 'Parent',
          status: 'In Progress',
          labels: [],
          assignee: [],
          dependencies: [],
          acceptanceCriteria: [],
          definitionOfDone: [],
          filePath,
        },
        {
          id: 'TASK-3.1',
          title: 'Child 1',
          status: 'Done',
          labels: [],
          assignee: [],
          dependencies: [],
          acceptanceCriteria: [],
          definitionOfDone: [],
          filePath: '/test/backlog/tasks/task-3.1.md',
          parentTaskId: 'TASK-3',
        },
        {
          id: 'TASK-3.2',
          title: 'Child 2',
          status: 'To Do',
          labels: [],
          assignee: [],
          dependencies: [],
          acceptanceCriteria: [],
          definitionOfDone: [],
          filePath: '/test/backlog/tasks/task-3.2.md',
          parentTaskId: 'TASK-3',
        },
      ]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-3');

      // Wait for setTimeout
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.subtaskSummaries).toEqual([
        { id: 'TASK-3.1', title: 'Child 1', status: 'Done' },
        { id: 'TASK-3.2', title: 'Child 2', status: 'To Do' },
      ]);
    });

    it('should not include parentTask when task has no parentTaskId', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Regular Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.parentTask).toBeUndefined();
      expect(taskDataCall![0].data.subtaskSummaries).toBeUndefined();
    });

    it('should include missingDependencyIds and blocked state for unresolved dependency links', async () => {
      const filePath = '/test/backlog/tasks/task-10.md';
      (mockParser.getTask as Mock).mockImplementation(async (taskId: string) => {
        if (taskId === 'TASK-10') {
          return {
            id: 'TASK-10',
            title: 'Needs missing dependency',
            status: 'To Do',
            labels: [],
            assignee: [],
            dependencies: ['TASK-404'],
            acceptanceCriteria: [],
            definitionOfDone: [],
            filePath,
          };
        }
        return undefined;
      });
      (mockParser.getTasks as Mock).mockResolvedValue([
        {
          id: 'TASK-10',
          title: 'Needs missing dependency',
          status: 'To Do',
          labels: [],
          assignee: [],
          dependencies: ['TASK-404'],
          acceptanceCriteria: [],
          definitionOfDone: [],
          filePath,
        },
      ]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-10');
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.isBlocked).toBe(true);
      expect(taskDataCall![0].data.missingDependencyIds).toEqual(['TASK-404']);
    });

    it('should treat an archived dependency as blocking unless it is in the final status', async () => {
      const filePath = '/test/backlog/tasks/task-10.md';
      const task = {
        id: 'TASK-10',
        title: 'Depends on archived work',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: ['TASK-20', 'TASK-21'],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
      };
      (mockParser.getTask as Mock).mockImplementation(async (taskId: string) =>
        taskId === 'TASK-10' ? task : undefined
      );
      (mockParser.getTasks as Mock).mockResolvedValue([task]);
      (mockParser.getArchivedTasks as Mock).mockResolvedValue([
        { ...task, id: 'TASK-20', status: 'Done', dependencies: [], folder: 'archive' },
        { ...task, id: 'TASK-21', status: 'In Progress', dependencies: [], folder: 'archive' },
      ]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-10');
      await new Promise((resolve) => setTimeout(resolve, 150));

      const taskDataCall = (mockWebview.postMessage as Mock).mock.calls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall![0].data.isBlocked).toBe(true);
      expect(taskDataCall![0].data.missingDependencyIds).toBeUndefined();
    });

    it('should mark archived tasks as archived so the UI can lock editing', async () => {
      const filePath = '/test/backlog/archive/tasks/task-30.md';
      const task = {
        id: 'TASK-30',
        title: 'Archived',
        status: 'Done',
        folder: 'archive',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
      };
      (mockParser.getTask as Mock).mockResolvedValue(task);
      (mockParser.getArchivedTasks as Mock).mockResolvedValue([task]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-30');
      await new Promise((resolve) => setTimeout(resolve, 150));

      const taskDataCall = (mockWebview.postMessage as Mock).mock.calls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall![0].data.isArchived).toBe(true);
    });

    it('should compute blocksTaskIds from cross-branch context for read-only tasks', async () => {
      const depPath = '/test/.backlog/branches/feature/backlog/tasks/task-10.md';
      const blockerPath = '/test/.backlog/branches/feature/backlog/tasks/task-11.md';
      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-10',
        title: 'Dependency Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: depPath,
        source: 'local-branch',
        branch: 'feature/x',
      });
      (mockParser.getTasks as Mock).mockResolvedValue([]);
      (mockParser.getBlockedByThisTask as Mock).mockResolvedValue([]);
      (mockParser.getTasksWithCrossBranch as Mock).mockResolvedValue([
        {
          id: 'TASK-10',
          title: 'Dependency Task',
          status: 'To Do',
          labels: [],
          assignee: [],
          dependencies: [],
          acceptanceCriteria: [],
          definitionOfDone: [],
          filePath: depPath,
          source: 'local-branch',
          branch: 'feature/x',
        },
        {
          id: 'TASK-11',
          title: 'Blocked Task',
          status: 'In Progress',
          labels: [],
          assignee: [],
          dependencies: ['TASK-10'],
          acceptanceCriteria: [],
          definitionOfDone: [],
          filePath: blockerPath,
          source: 'local-branch',
          branch: 'feature/x',
        },
      ]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask({
        taskId: 'TASK-10',
        filePath: depPath,
        source: 'local-branch',
        branch: 'feature/x',
      });
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.blocksTaskIds).toEqual(['TASK-11']);
    });
  });

  describe('sendTaskData body section HTML', () => {
    it('renders local images in every section and allows them through CSP', async () => {
      const image = '![Mockup](../assets/mockup.png)';
      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Images',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        description: image,
        implementationPlan: image,
        implementationNotes: image,
        finalSummary: image,
        filePath: '/test/backlog/tasks/task-1.md',
      });
      mockWebview.asWebviewUri = vi.fn((uri: vscode.Uri) =>
        Object.assign(uri, {
          toString: () => `https://webview.test${uri.fsPath}`,
        })
      );
      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      await vi.waitFor(() => {
        expect(mockWebview.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'taskData',
            data: expect.objectContaining(
              Object.fromEntries(
                ['descriptionHtml', 'planHtml', 'notesHtml', 'finalSummaryHtml'].map((field) => [
                  field,
                  expect.stringContaining(
                    'src="https://webview.test/test/backlog/assets/mockup.png"'
                  ),
                ])
              )
            ),
          })
        );
      });
      expect(mockWebview.html).toContain('img-src test-csp https: data:;');
      expect(mockWebview.html).toContain("default-src 'none';");
    });

    it('allows workspace folders as resource roots when the panel is created', async () => {
      const workspace = vscode.workspace as { workspaceFolders?: unknown };
      workspace.workspaceFolders = [{ uri: vscode.Uri.file('/test'), name: 'test' }];
      try {
        (mockParser.getTask as Mock).mockResolvedValue({
          id: 'TASK-1',
          title: 'Images',
          status: 'To Do',
          labels: [],
          assignee: [],
          dependencies: [],
          description: '![Mockup](/assets/mockup.png)',
          filePath: '/test/backlog/tasks/task-1.md',
        });
        const optionsBefore = mockWebview.options;
        const provider = new TaskDetailProvider(extensionUri, mockParser);
        await provider.openTask('TASK-1');
        await vi.waitFor(() => expect(mockWebview.postMessage).toHaveBeenCalled());
        expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
          'backlog.taskDetail',
          expect.any(String),
          expect.anything(),
          expect.objectContaining({ localResourceRoots: [extensionUri, vscode.Uri.file('/test')] })
        );
        // Changing webview.options reloads the webview, so rendering must leave it alone.
        expect(mockWebview.options).toBe(optionsBefore);
      } finally {
        workspace.workspaceFolders = undefined;
      }
    });

    it('should include planHtml when task has a plan', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Task with plan',
        description: '',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        implementationPlan: '1. Step one\n2. Step two',
        filePath,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.planHtml).toContain('Step one');
    });

    it('should include notesHtml when task has implementationNotes', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Task with notes',
        description: '',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        implementationNotes: 'Found that X required Y approach.',
        filePath,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.notesHtml).toContain('Found that X required Y approach');
    });

    it('should include finalSummaryHtml when task has finalSummary', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Task with summary',
        description: '',
        status: 'Done',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        finalSummary: 'Completed with approach Z.',
        filePath,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.finalSummaryHtml).toContain('Completed with approach Z');
    });

    it('should send empty strings for missing body sections', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Task with no body sections',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.planHtml).toBe('');
      expect(taskDataCall![0].data.notesHtml).toBe('');
      expect(taskDataCall![0].data.finalSummaryHtml).toBe('');
    });
  });

  describe('sendTaskData isArchived', () => {
    it('should set isArchived: true when task folder is archive', async () => {
      const filePath = '/test/backlog/archive/tasks/task-5.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-5',
        title: 'Archived Task',
        description: 'Description',
        status: 'Done',
        priority: undefined,
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: filePath,
        folder: 'archive',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      await provider.openTask('TASK-5');

      // Wait for setTimeout in openTask
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.isArchived).toBe(true);
      expect(taskDataCall![0].data.isDraft).toBe(false);
    });

    it('should set isArchived: false when task folder is tasks', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Regular Task',
        description: 'Description',
        status: 'To Do',
        priority: undefined,
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: filePath,
        folder: 'tasks',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      await provider.openTask('TASK-1');

      // Wait for setTimeout in openTask
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.isArchived).toBe(false);
    });
  });

  describe('read-only cross-branch task behavior', () => {
    it('includes read-only metadata in taskData for cross-branch tasks', async () => {
      const filePath = '/test/.backlog/branches/feature/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Cross Branch Task',
        description: 'Description',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
        source: 'local-branch',
        branch: 'feature/other',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.isReadOnly).toBe(true);
      expect(taskDataCall![0].data.readOnlyReason).toContain('feature/other');
    });

    it('blocks updateField writes for read-only tasks', async () => {
      const filePath = '/test/.backlog/branches/feature/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Cross Branch Task',
        description: 'Description',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
        source: 'local-branch',
        branch: 'feature/other',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'updateField', field: 'title', value: 'Should not save' });

      expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
        expect.stringContaining('read-only')
      );
      expect(mockWriter.updateTask).not.toHaveBeenCalled();
    });

    it('keeps local tasks editable even when branch metadata exists', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Local Task',
        description: 'Description',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
        source: 'local',
        branch: 'feature/current',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      await new Promise((resolve) => setTimeout(resolve, 150));

      const postMessageCalls = (mockWebview.postMessage as Mock).mock.calls;
      const taskDataCall = postMessageCalls.find(
        (call: unknown[]) => (call[0] as { type: string }).type === 'taskData'
      );
      expect(taskDataCall).toBeTruthy();
      expect(taskDataCall![0].data.isReadOnly).toBe(false);
      expect(taskDataCall![0].data.readOnlyReason).toBeUndefined();
    });
  });

  it('checks the draft through the writer after confirmation and keeps it open on refusal', async () => {
    const filePath = '/test/backlog/drafts/draft-1.md';
    (mockParser.getTask as Mock).mockResolvedValue({
      id: 'DRAFT-1',
      title: 'Draft',
      status: 'Draft',
      folder: 'drafts',
      filePath,
      labels: [],
      assignee: [],
      dependencies: [],
      acceptanceCriteria: [],
      definitionOfDone: [],
    });
    const provider = new TaskDetailProvider(extensionUri, mockParser);
    await provider.openTask('DRAFT-1');
    const handler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
    (vscode.window.showWarningMessage as Mock)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce('Discard');
    await handler({ type: 'discardDraft' });
    expect(mockWriter.discardDraft).not.toHaveBeenCalled();
    mockWriter.discardDraft.mockImplementationOnce(() => {
      throw new Error('read-only');
    });
    await handler({ type: 'discardDraft' });
    expect(mockWriter.discardDraft).toHaveBeenCalledWith(filePath, mockParser);
    expect(fs.unlinkSync).not.toHaveBeenCalled();
    expect(mockPanel.dispose).not.toHaveBeenCalled();
  });

  it('ignores actions from the previous project when switching to the same ID in 2.x', async () => {
    const provider = new TaskDetailProvider(extensionUri, mockParser);
    const task = {
      id: 'TASK-1',
      title: 'Old',
      folder: 'tasks',
      status: 'Done',
      filePath: '/old/backlog/tasks/task-1.md',
      assignee: [],
      labels: [],
      dependencies: [],
      acceptanceCriteria: [],
      definitionOfDone: [],
    };
    vi.mocked(mockParser.getTask).mockResolvedValue(task as never);
    await provider.openTask('TASK-1');
    const handler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
    const next = {
      ...mockParser,
      format: { resolve: () => '2.x' },
      getVisibleTask: vi.fn().mockResolvedValue({
        ...task,
        filePath: '/new/backlog/tasks/task-1.md',
        fileRevision: 'new',
      }),
    } as unknown as BacklogParser;
    provider.setParser(next);
    await handler({ type: 'archiveTask', taskId: 'TASK-1' });
    await handler({ type: 'restoreTask', taskId: 'TASK-1' });
    expect(mockWriter.archiveTask).not.toHaveBeenCalled();
    expect(mockWriter.restoreArchivedTask).not.toHaveBeenCalled();
  });
  describe('handleMessage restoreTask', () => {
    it('should call restoreArchivedTask and close panel', async () => {
      const filePath = '/test/backlog/archive/tasks/task-5.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-5',
        title: 'Archived Task',
        status: 'Done',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
        folder: 'archive',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-5');

      // Get message handler
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];

      await messageHandler({ type: 'restoreTask', taskId: 'TASK-5' });

      expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
        expect.stringContaining('restored')
      );
      expect(mockPanel.dispose).toHaveBeenCalled();
    });
  });

  describe('handleMessage deleteTask', () => {
    it('should show confirmation dialog before deleting', async () => {
      const filePath = '/test/backlog/archive/tasks/task-5.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-5',
        title: 'Task to Delete',
        status: 'Done',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
        folder: 'archive',
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-5');

      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];

      await messageHandler({ type: 'deleteTask', taskId: 'TASK-5' });

      expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
        expect.stringContaining('Task to Delete'),
        expect.objectContaining({ modal: true }),
        'Delete'
      );
    });
  });

  describe('handleMessage dependency linking', () => {
    it('creates a milestone and assigns it to the current task', async () => {
      const currentTask = {
        id: 'TASK-1',
        title: 'Current Task',
        status: 'In Progress',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
        folder: 'tasks',
      };

      (mockParser.getTask as Mock).mockResolvedValue(currentTask);
      (mockParser.getTasks as Mock).mockResolvedValue([currentTask]);
      mockWriter.createMilestone.mockResolvedValue({ id: 'm-2', name: 'Launch' });

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      mockWriter.createMilestone.mockClear();
      mockWriter.updateTask.mockClear();
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'createMilestone', milestoneTitle: 'Launch' });

      expect(mockWriter.createMilestone).toHaveBeenCalledWith(
        '/test/backlog',
        'Launch',
        undefined,
        mockParser
      );
      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'TASK-1',
        { milestone: 'm-2' },
        mockParser,
        expect.any(String)
      );
      expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
        'Created milestone "Launch"'
      );
    });

    it('canonicalizes milestone title updates to known milestone IDs', async () => {
      const currentTask = {
        id: 'TASK-1',
        title: 'Current Task',
        status: 'In Progress',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
        folder: 'tasks',
      };

      (mockParser.getTask as Mock).mockResolvedValue(currentTask);
      (mockParser.getTasks as Mock).mockResolvedValue([currentTask]);
      (mockParser.getMilestones as Mock).mockResolvedValue([{ id: 'm-1', name: 'Launch' }]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      mockWriter.updateTask.mockClear();
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'updateField', field: 'milestone', value: 'Launch' });

      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'TASK-1',
        { milestone: 'm-1' },
        mockParser,
        expect.any(String),
        {}
      );
    });

    it('recovers refused Markdown in an unsaved document before leaving the project', async () => {
      const provider = new TaskDetailProvider(extensionUri, mockParser);
      const task = {
        id: 'TASK-1',
        title: 'Task',
        status: 'To Do',
        filePath: '/test/backlog/tasks/task-1.md',
        folder: 'tasks',
      };
      vi.mocked(mockParser.getTask).mockResolvedValue(task as never);
      await provider.openTask('TASK-1');
      mockWriter.updateTask.mockRejectedValueOnce(new Error('refused'));
      const handler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await handler({
        type: 'updateField',
        field: 'description',
        base: 'Old',
        value: 'Please recover this.',
      });
      const ack = new vscode.EventEmitter();
      vi.mocked(mockWebview.onDidReceiveMessage!).mockImplementation(ack.event);
      const show = vi.fn();
      const pending = provider.flushPendingEdits(show);
      ack.fire({ type: 'editsFlushed', requestId: 1 });
      await pending;
      expect(show).toHaveBeenCalledWith(expect.stringContaining('Please recover this.'));
      ack.dispose();
    });

    it("passes a text editor's session, with what it last wrote, on to the writer", async () => {
      const currentTask = {
        id: 'TASK-1',
        title: 'Current Task',
        status: 'In Progress',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1-session.md',
        folder: 'tasks',
      };
      (mockParser.getTask as Mock).mockResolvedValue(currentTask);
      (mockParser.getTasks as Mock).mockResolvedValue([currentTask]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      const save = async (value: string, base: string) => {
        mockWriter.updateTask.mockClear();
        await messageHandler({ type: 'updateField', field: 'implementationNotes', value, base });
        return mockWriter.updateTask.mock.calls[0]?.[4];
      };

      expect(await save('Old. New', 'Old.')).toEqual({
        editSessions: { implementationNotes: { base: 'Old.', written: undefined } },
      });
      // A refused save is not what the session last wrote
      mockWriter.updateTask.mockRejectedValueOnce(new Error('refused'));
      expect(await save('Old. Newer', 'Old.')).toEqual({
        editSessions: { implementationNotes: { base: 'Old.', written: 'Old. New' } },
      });
      expect(await save('Old.', 'Old.')).toEqual({
        editSessions: { implementationNotes: { base: 'Old.', written: 'Old. New' } },
      });
      // Another session (another base) has written nothing yet
      expect(await save('Other!', 'Other')).toEqual({
        editSessions: { implementationNotes: { base: 'Other', written: undefined } },
      });
      // Nor has one on another task file with the same base
      currentTask.filePath = '/test/backlog/tasks/task-1-other.md';
      expect(await save('Other!!', 'Other')).toEqual({
        editSessions: { implementationNotes: { base: 'Other', written: undefined } },
      });
    });

    it('shows the task as saved again after a refused checklist save', async () => {
      // The checklist editor drew the edit (and remembers a rename for its next toggle) before
      // the save; when the writer refuses, the file is unchanged, so the panel shows it again
      const currentTask = {
        id: 'TASK-1',
        title: 'Current Task',
        status: 'In Progress',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [{ id: 1, checked: false, text: 'Old' }],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
        folder: 'tasks',
      };
      (mockParser.getTask as Mock).mockResolvedValue(currentTask);
      (mockParser.getTasks as Mock).mockResolvedValue([currentTask]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];

      for (const [field, resent] of [
        ['acceptanceCriteria', true],
        ['description', false],
      ] as const) {
        mockWriter.updateTask.mockRejectedValueOnce(new Error('refused'));
        (mockWebview.postMessage as Mock).mockClear();
        await messageHandler({ type: 'updateField', field, value: 'New' });
        const sent = (mockWebview.postMessage as Mock).mock.calls.map(([m]) => m.type);
        // A refused description autosave leaves the editor as typed
        expect(sent.includes('taskData')).toBe(resent);
        expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
          'Failed to update task: Error: refused'
        );
      }
    });

    it('adds blocked-by link by updating current task dependencies', async () => {
      const currentTask = {
        id: 'TASK-1',
        title: 'Current Task',
        status: 'In Progress',
        labels: [],
        assignee: [],
        dependencies: ['TASK-2'],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
        folder: 'tasks',
      };
      const candidateTask = {
        id: 'TASK-4',
        title: 'Candidate Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-4.md',
        folder: 'tasks',
      };

      (mockParser.getTask as Mock).mockImplementation(async (id: string) => {
        if (id === 'TASK-1') return currentTask;
        if (id === 'TASK-4') return candidateTask;
        return undefined;
      });
      (mockParser.getTasks as Mock).mockResolvedValue([currentTask, candidateTask]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      mockWriter.updateTask.mockClear();
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'addBlockedByLink', taskId: 'TASK-4' });

      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'TASK-1',
        { dependencies: ['TASK-2', 'TASK-4'] },
        mockParser,
        expect.any(String)
      );
    });

    it('adds blocks link by updating target task dependencies', async () => {
      const currentTask = {
        id: 'TASK-1',
        title: 'Current Task',
        status: 'In Progress',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
        folder: 'tasks',
      };
      const targetTask = {
        id: 'TASK-4',
        title: 'Target Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: ['TASK-8'],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-4.md',
        folder: 'tasks',
      };

      (mockParser.getTask as Mock).mockImplementation(async (id: string) => {
        if (id === 'TASK-1') return currentTask;
        if (id === 'TASK-4') return targetTask;
        return undefined;
      });
      (mockParser.getTasks as Mock).mockResolvedValue([currentTask, targetTask]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      mockWriter.updateTask.mockClear();
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'addBlocksLink', taskId: 'TASK-4' });

      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'TASK-4',
        { dependencies: ['TASK-8', 'TASK-1'] },
        mockParser
      );
    });

    it('ignores duplicate blocked-by link additions', async () => {
      const currentTask = {
        id: 'TASK-1',
        title: 'Current Task',
        status: 'In Progress',
        labels: [],
        assignee: [],
        dependencies: ['TASK-2'],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
        folder: 'tasks',
      };
      (mockParser.getTask as Mock).mockResolvedValue(currentTask);
      (mockParser.getTasks as Mock).mockResolvedValue([currentTask]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      mockWriter.updateTask.mockClear();
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'addBlockedByLink', taskId: 'TASK-2' });

      expect(mockWriter.updateTask).not.toHaveBeenCalled();
    });

    it('blocks dependency link mutations for read-only current task', async () => {
      const filePath = '/test/.backlog/branches/feature/task-1.md';
      const readOnlyTask = {
        id: 'TASK-1',
        title: 'Cross Branch Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
        source: 'local-branch',
        branch: 'feature/other',
      };
      (mockParser.getTask as Mock).mockResolvedValue(readOnlyTask);
      (mockParser.getTasksWithCrossBranch as Mock).mockResolvedValue([readOnlyTask]);
      (mockParser.getTasks as Mock).mockResolvedValue([]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      mockWriter.updateTask.mockClear();
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'addBlockedByLink', taskId: 'TASK-4' });

      expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
        expect.stringContaining('read-only')
      );
      expect(mockWriter.updateTask).not.toHaveBeenCalled();
    });

    it('removes blocked-by link by filtering dependency from current task', async () => {
      const currentTask = {
        id: 'TASK-1',
        title: 'Current Task',
        status: 'In Progress',
        labels: [],
        assignee: [],
        dependencies: ['TASK-2', 'TASK-4'],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
        folder: 'tasks',
      };

      (mockParser.getTask as Mock).mockResolvedValue(currentTask);
      (mockParser.getTasks as Mock).mockResolvedValue([currentTask]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      mockWriter.updateTask.mockClear();
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'removeBlockedByLink', taskId: 'TASK-2' });

      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'TASK-1',
        { dependencies: ['TASK-4'] },
        mockParser,
        expect.any(String)
      );
    });

    it('removes blocks link by filtering current task from target task dependencies', async () => {
      const currentTask = {
        id: 'TASK-1',
        title: 'Current Task',
        status: 'In Progress',
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
        folder: 'tasks',
      };
      const targetTask = {
        id: 'TASK-4',
        title: 'Target Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: ['TASK-8', 'TASK-1'],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-4.md',
        folder: 'tasks',
      };

      (mockParser.getTask as Mock).mockImplementation(async (id: string) => {
        if (id === 'TASK-1') return currentTask;
        if (id === 'TASK-4') return targetTask;
        return undefined;
      });
      (mockParser.getTasks as Mock).mockResolvedValue([currentTask, targetTask]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      mockWriter.updateTask.mockClear();
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'removeBlocksLink', taskId: 'TASK-4' });

      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'TASK-4',
        { dependencies: ['TASK-8'] },
        mockParser
      );
    });

    it('ignores removeBlockedByLink when taskId not in dependencies', async () => {
      const currentTask = {
        id: 'TASK-1',
        title: 'Current Task',
        status: 'In Progress',
        labels: [],
        assignee: [],
        dependencies: ['TASK-2'],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: '/test/backlog/tasks/task-1.md',
        folder: 'tasks',
      };
      (mockParser.getTask as Mock).mockResolvedValue(currentTask);
      (mockParser.getTasks as Mock).mockResolvedValue([currentTask]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      mockWriter.updateTask.mockClear();
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'removeBlockedByLink', taskId: 'TASK-99' });

      expect(mockWriter.updateTask).not.toHaveBeenCalled();
    });

    it('blocks removeBlockedByLink for read-only current task', async () => {
      const filePath = '/test/.backlog/branches/feature/task-1.md';
      const readOnlyTask = {
        id: 'TASK-1',
        title: 'Cross Branch Task',
        status: 'To Do',
        labels: [],
        assignee: [],
        dependencies: ['TASK-2'],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath,
        source: 'local-branch',
        branch: 'feature/other',
      };
      (mockParser.getTask as Mock).mockResolvedValue(readOnlyTask);
      (mockParser.getTasksWithCrossBranch as Mock).mockResolvedValue([readOnlyTask]);
      (mockParser.getTasks as Mock).mockResolvedValue([]);

      const provider = new TaskDetailProvider(extensionUri, mockParser);
      await provider.openTask('TASK-1');

      mockWriter.updateTask.mockClear();
      const messageHandler = (mockWebview.onDidReceiveMessage as Mock).mock.calls[0][0];
      await messageHandler({ type: 'removeBlockedByLink', taskId: 'TASK-2' });

      expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
        expect.stringContaining('read-only')
      );
      expect(mockWriter.updateTask).not.toHaveBeenCalled();
    });
  });

  describe('getCurrentTaskId', () => {
    it('should return undefined when no task is open', () => {
      expect(TaskDetailProvider.getCurrentTaskId()).toBeUndefined();
    });

    it('should return the current task ID when a task is open', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Test Task',
        description: 'Description',
        status: 'To Do',
        priority: undefined,
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: filePath,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      await provider.openTask('TASK-1');

      expect(TaskDetailProvider.getCurrentTaskId()).toBe('TASK-1');
    });

    it('should return undefined after panel is disposed', async () => {
      const filePath = '/test/backlog/tasks/task-1.md';

      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'TASK-1',
        title: 'Test Task',
        description: 'Description',
        status: 'To Do',
        priority: undefined,
        labels: [],
        assignee: [],
        dependencies: [],
        acceptanceCriteria: [],
        definitionOfDone: [],
        filePath: filePath,
      });

      const provider = new TaskDetailProvider(extensionUri, mockParser);

      await provider.openTask('TASK-1');
      expect(TaskDetailProvider.getCurrentTaskId()).toBe('TASK-1');

      // Simulate panel disposal
      const disposeCallback = (mockPanel as { _disposeCallback?: () => void })._disposeCallback;
      if (disposeCallback) {
        disposeCallback();
      }

      expect(TaskDetailProvider.getCurrentTaskId()).toBeUndefined();
    });
  });
});
