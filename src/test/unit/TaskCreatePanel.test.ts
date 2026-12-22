import { describe, it, expect, vi, beforeEach, afterEach, Mock } from 'vitest';
import { getPriorityOptions } from '../../core/priorityConfig';
import * as vscode from 'vscode';
import { TaskCreatePanel } from '../../providers/TaskCreatePanel';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';
import { TaskDetailProvider } from '../../providers/TaskDetailProvider';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// vscode mock is provided via vitest.config.mts alias

describe('TaskCreatePanel', () => {
  let extensionUri: vscode.Uri;
  let mockParser: BacklogParser;
  let mockWriter: BacklogWriter;
  let mockPanel: Partial<vscode.WebviewPanel>;
  let mockWebview: Partial<vscode.Webview>;
  let mockTaskDetailProvider: TaskDetailProvider;
  let mockTasksProvider: { refresh: Mock };
  let messageHandler: (message: unknown) => Promise<void>;
  let disposeCallback: () => void;

  beforeEach(() => {
    extensionUri = vscode.Uri.file('/test/extension');

    mockWebview = {
      html: '',
      asWebviewUri: vi.fn((uri) => uri),
      onDidReceiveMessage: vi.fn((handler) => {
        messageHandler = handler;
        return { dispose: vi.fn() };
      }),
      postMessage: vi.fn().mockResolvedValue(true),
      cspSource: 'test-csp',
    };

    mockPanel = {
      webview: mockWebview as vscode.Webview,
      reveal: vi.fn(),
      title: '',
      dispose: vi.fn(),
      onDidDispose: vi.fn((callback: () => void) => {
        disposeCallback = callback;
        return { dispose: vi.fn() };
      }),
    };

    (vscode.window.createWebviewPanel as Mock).mockReturnValue(mockPanel);

    mockParser = {
      getTask: vi.fn().mockResolvedValue({
        id: 'DRAFT-1',
        filePath: '/test/backlog/drafts/draft-1.md',
        title: 'Untitled',
      }),
      getStatuses: vi.fn().mockResolvedValue(['To Do', 'In Progress', 'Done']),
      getPriorityOptions: vi.fn().mockResolvedValue(getPriorityOptions()),
      getUniqueLabels: vi.fn().mockResolvedValue([]),
      getUniqueAssignees: vi.fn().mockResolvedValue([]),
      getMilestones: vi.fn().mockResolvedValue([]),
      resolveMilestone: vi.fn().mockImplementation(async (raw: string) => {
        const normalized = String(raw || '').trim();
        return normalized || undefined;
      }),
      invalidateMilestoneCache: vi.fn(),
    } as unknown as BacklogParser;

    mockWriter = {
      discardDraft: vi.fn(),
      createDraft: vi
        .fn()
        .mockResolvedValue({ id: 'DRAFT-1', filePath: '/test/backlog/drafts/draft-1.md' }),
      updateTask: vi.fn().mockResolvedValue(undefined),
      promoteDraft: vi.fn().mockResolvedValue('TASK-1'),
      createMilestone: vi.fn().mockResolvedValue({ id: 'm-1', name: 'Launch' }),
    } as unknown as BacklogWriter;

    mockTaskDetailProvider = {
      openTask: vi.fn(),
    } as unknown as TaskDetailProvider;

    mockTasksProvider = { refresh: vi.fn() };

    // Clear static state between tests
    TaskCreatePanel['currentPanel'] = undefined;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  function showPanel() {
    TaskCreatePanel.show(extensionUri, mockWriter, mockParser, '/test/backlog', {
      tasksProvider: mockTasksProvider,
      taskDetailProvider: mockTaskDetailProvider,
    });
  }

  describe('show', () => {
    it('should create a new webview panel', () => {
      showPanel();

      expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
        'backlog.createTask',
        'Create New Task',
        vscode.ViewColumn.One,
        expect.objectContaining({
          enableScripts: true,
          retainContextWhenHidden: true,
        })
      );
    });

    it('should reveal existing panel if already open', () => {
      showPanel();
      showPanel();

      expect(vscode.window.createWebviewPanel).toHaveBeenCalledTimes(1);
      expect(mockPanel.reveal).toHaveBeenCalled();
    });

    it('should include form elements in webview content', () => {
      showPanel();

      const html = mockWebview.html as string;
      expect(html).toContain('id="titleInput"');
      expect(html).toContain('id="descriptionTextarea"');
      expect(html).toContain('id="milestoneInput"');
      expect(html).toContain('id="createBtn"');
      expect(html).toContain('id="discardBtn"');
      expect(html).toContain('Create New Task');
    });

    it('should have Create Task button and Discard Draft button', () => {
      showPanel();

      const html = mockWebview.html as string;
      expect(html).toContain('>Create Task</button>');
      expect(html).toContain('>Discard Draft</button>');
    });

    it('should mark title as required in the form', () => {
      showPanel();

      const html = mockWebview.html as string;
      expect(html).toContain('Title');
      expect(html).toMatch(/required/i);
    });
  });

  describe('draft initialization', () => {
    it('should create a draft immediately on panel open', async () => {
      showPanel();

      // Wait for the async initDraft to complete
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalledWith('/test/backlog', mockParser);
      });
    });

    it('should handle draft creation failure gracefully', async () => {
      (mockWriter.createDraft as Mock).mockRejectedValue(new Error('Disk full'));

      // Should not throw
      showPanel();

      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });
    });
  });

  describe('autosave', () => {
    beforeEach(() => {
      showPanel();
    });

    it('saves the old draft before leaving, ignoring queued promotion in a new project', async () => {
      TaskCreatePanel.leaveProject();
      expect(mockWebview.postMessage).toHaveBeenCalledWith({ type: 'leaveProject' });
      await messageHandler({ type: 'createTask', title: 'Late' });
      await messageHandler({
        type: 'saveBeforeLeaving',
        title: 'Unsent title',
        description: 'Pending',
      });
      expect(mockWriter.promoteDraft).not.toHaveBeenCalled();
      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'DRAFT-1',
        { title: 'Unsent title', description: 'Pending' },
        mockParser
      );
      expect(mockPanel.dispose).toHaveBeenCalled();
    });

    it('should update draft on autosave message', async () => {
      // Wait for draft init
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });

      await messageHandler({
        type: 'autosave',
        title: 'My Task',
        description: 'Some description',
      });

      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'DRAFT-1',
        { title: 'My Task', description: 'Some description' },
        mockParser
      );
    });

    it('should send autosaved confirmation back to webview', async () => {
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });

      await messageHandler({
        type: 'autosave',
        title: 'My Task',
        description: '',
      });

      expect(mockWebview.postMessage).toHaveBeenCalledWith({ type: 'autosaved' });
    });

    it('queues the first autosave until draft allocation finishes', async () => {
      let finish!: (draft: { id: string; filePath: string }) => void;
      (mockWriter.createDraft as Mock).mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        })
      );
      TaskCreatePanel['currentPanel'] = undefined;
      showPanel();
      const pending = messageHandler({ type: 'autosave', title: 'My Task', description: '' });
      expect(mockWriter.updateTask).not.toHaveBeenCalled();
      finish({ id: 'DRAFT-5', filePath: '/test/backlog/drafts/draft-5.md' });
      await pending;
      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'DRAFT-5',
        expect.objectContaining({ title: 'My Task' }),
        mockParser
      );
    });

    it('should mark hasContent when title is non-empty', async () => {
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });

      await messageHandler({
        type: 'autosave',
        title: 'My Task',
        description: '',
      });

      // Verify hasContent is true by checking passive close behavior
      // (passive close with content should NOT delete the draft)
      disposeCallback();

      // Give async handleDispose time to run
      await vi.waitFor(() => {
        // getTask should NOT have been called for deletion
        // (it was only called if it would delete the draft)
      });

      // Parser.getTask not called for deletion since hasContent is true
      expect(mockParser.getTask).not.toHaveBeenCalled();
    });

    it('should pass undefined for empty title and description', async () => {
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });

      await messageHandler({
        type: 'autosave',
        title: '',
        description: '',
      });

      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'DRAFT-1',
        { title: undefined, description: undefined },
        mockParser
      );
    });
  });

  describe('createTask (submit / promote)', () => {
    beforeEach(async () => {
      showPanel();
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });
    });

    it('should promote draft on submit', async () => {
      await messageHandler({
        type: 'createTask',
        title: 'New Task',
        description: 'Description',
      });

      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'DRAFT-1',
        { title: 'New Task', description: 'Description' },
        mockParser
      );
      expect(mockWriter.promoteDraft).toHaveBeenCalledWith('DRAFT-1', mockParser, undefined, {
        asNewTask: true,
      });
    });

    it('should dispose panel and open task detail on success', async () => {
      await messageHandler({
        type: 'createTask',
        title: 'New Task',
        description: 'Description',
      });

      expect(mockPanel.dispose).toHaveBeenCalled();
      expect(mockTaskDetailProvider.openTask).toHaveBeenCalledWith('TASK-1');
    });

    it('should refresh views on success', async () => {
      await messageHandler({
        type: 'createTask',
        title: 'New Task',
        description: 'Description',
      });

      expect(mockTasksProvider.refresh).toHaveBeenCalled();
    });

    it('should show success message with task title', async () => {
      await messageHandler({
        type: 'createTask',
        title: 'New Task',
        description: 'Description',
      });

      expect(vscode.window.showInformationMessage).toHaveBeenCalledWith('Created task "New Task"');
    });

    it('should pass undefined description when empty', async () => {
      await messageHandler({
        type: 'createTask',
        title: 'Minimal Task',
        description: '',
      });

      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'DRAFT-1',
        { title: 'Minimal Task', description: undefined },
        mockParser
      );
    });

    it('should persist milestone when provided on submit', async () => {
      await messageHandler({
        type: 'createTask',
        title: 'Milestoned Task',
        description: '',
        milestone: 'm-1',
      });

      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'DRAFT-1',
        { title: 'Milestoned Task', description: undefined, milestone: 'm-1' },
        mockParser
      );
    });

    it('should send error message on promote failure', async () => {
      (mockWriter.promoteDraft as Mock).mockRejectedValue(new Error('Promote failed'));

      await messageHandler({
        type: 'createTask',
        title: 'New Task',
        description: 'Description',
      });

      expect(mockWebview.postMessage).toHaveBeenCalledWith({
        type: 'error',
        message: expect.stringContaining('Promote failed'),
      });
    });

    it('should not dispose panel on failure', async () => {
      (mockWriter.promoteDraft as Mock).mockRejectedValue(new Error('Promote failed'));

      await messageHandler({
        type: 'createTask',
        title: 'New Task',
        description: 'Description',
      });

      expect(mockPanel.dispose).not.toHaveBeenCalled();
    });

    it('should send validation error when title is empty', async () => {
      await messageHandler({
        type: 'createTask',
        title: '',
        description: 'Description',
      });

      expect(mockWebview.postMessage).toHaveBeenCalledWith({
        type: 'validationError',
        field: 'title',
        message: 'Title is required',
      });
      expect(mockWriter.promoteDraft).not.toHaveBeenCalled();
    });

    it('should send validation error when title is only whitespace', async () => {
      await messageHandler({
        type: 'createTask',
        title: '   ',
        description: 'Description',
      });

      expect(mockWebview.postMessage).toHaveBeenCalledWith({
        type: 'validationError',
        field: 'title',
        message: 'Title is required',
      });
      expect(mockWriter.promoteDraft).not.toHaveBeenCalled();
    });

    it('should fallback to inline create+promote if init failed', async () => {
      // Reset mock calls from previous showPanel in beforeEach
      (mockWriter.createDraft as Mock).mockReset();
      (mockWriter.createDraft as Mock)
        .mockRejectedValueOnce(new Error('Init failed'))
        .mockResolvedValueOnce({ id: 'DRAFT-2', filePath: '/test/backlog/drafts/draft-2.md' });
      (mockWriter.updateTask as Mock).mockReset().mockResolvedValue(undefined);
      (mockWriter.promoteDraft as Mock)
        .mockReset()
        .mockResolvedValue('/test/backlog/tasks/task-2.md');

      TaskCreatePanel['currentPanel'] = undefined;
      showPanel();

      // Wait for failed init
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalledTimes(1);
      });

      await messageHandler({
        type: 'createTask',
        title: 'Fallback Task',
        description: '',
      });

      // Should have called createDraft again inline
      expect(mockWriter.createDraft).toHaveBeenCalledTimes(2);
      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'DRAFT-2',
        { title: 'Fallback Task', description: undefined },
        mockParser
      );
      expect(mockWriter.promoteDraft).toHaveBeenCalledWith('DRAFT-2', mockParser, undefined, {
        asNewTask: true,
      });
    });
  });

  describe('2.x panel ownership', () => {
    let dir: string, parser: BacklogParser;
    const real = new BacklogWriter();
    beforeEach(() => {
      dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'draft-panel-')), 'backlog');
      fs.mkdirSync(dir);
      fs.writeFileSync(
        path.join(dir, 'config.yml'),
        'backlog_data_version: 2\nfilesystem_only: true\n'
      );
      parser = new BacklogParser(dir);
    });
    afterEach(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
    async function launch() {
      TaskCreatePanel.show(extensionUri, real, parser, dir, {
        tasksProvider: mockTasksProvider,
        taskDetailProvider: mockTaskDetailProvider,
      });
      await vi.waitFor(async () => expect(await parser.getTask('DRAFT-1')).toBeDefined());
      return (await parser.getTask('DRAFT-1'))!.filePath;
    }
    it('does not save, promote or discard an externally replaced draft at the original path', async () => {
      const file = await launch();
      const replacement = fs.readFileSync(file, 'utf8').replace('Untitled', 'From CLI');
      fs.writeFileSync(file, replacement);
      await messageHandler({ type: 'autosave', title: 'Edited' });
      await messageHandler({ type: 'createTask', title: 'Edited' });
      await messageHandler({ type: 'discardDraft' });
      expect(fs.readFileSync(file, 'utf8')).toBe(replacement);
      expect(await parser.getTasks()).toHaveLength(0);
    });
    it('keeps description-only drafts on passive close', async () => {
      const file = await launch();
      await messageHandler({ type: 'autosave', description: 'Draft text' });
      await disposeCallback();
      expect(fs.readFileSync(file, 'utf8')).toContain('Draft text');
    });
    it('can autosave twice and promote its own draft', async () => {
      await launch();
      await messageHandler({ type: 'autosave', title: 'One' });
      await messageHandler({ type: 'autosave', title: 'Two' });
      await messageHandler({ type: 'createTask', title: 'Three' });
      expect((await parser.getTask('TASK-1'))?.title).toBe('Three');
    });
    it('cleans up even if closed before the empty draft was created', async () => {
      TaskCreatePanel.show(extensionUri, real, parser, dir, {
        tasksProvider: mockTasksProvider,
        taskDetailProvider: mockTaskDetailProvider,
      });
      await disposeCallback();
      expect(fs.readdirSync(path.join(dir, 'drafts'))).toEqual([]);
    });
  });

  describe('discard draft', () => {
    beforeEach(async () => {
      showPanel();
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });
    });

    it('uses the guarded writer on passive close and keeps a replacement file', async () => {
      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'DRAFT-1',
        folder: 'drafts',
        filePath: '/test/backlog/drafts/draft-1.md',
      });
      disposeCallback();
      await vi.waitFor(() =>
        expect(mockWriter.discardDraft).toHaveBeenCalledWith(
          '/test/backlog/drafts/draft-1.md',
          mockParser
        )
      );
      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'DRAFT-1',
        folder: 'drafts',
        filePath: '/test/backlog/drafts/draft-1 - Replacement.md',
      });
      await messageHandler({ type: 'discardDraft' });
      expect(mockWriter.discardDraft).toHaveBeenCalledTimes(1);
    });

    it('should delete draft and dispose panel', async () => {
      await messageHandler({ type: 'discardDraft' });

      expect(mockParser.getTask).toHaveBeenCalledWith('DRAFT-1');
      expect(mockPanel.dispose).toHaveBeenCalled();
    });

    it('does not delete the draft once it has been archived elsewhere', async () => {
      const archivedPath = path.join(os.tmpdir(), `archived-draft-${Date.now()}.md`);
      fs.writeFileSync(archivedPath, 'archived', 'utf-8');
      (mockParser.getTask as Mock).mockResolvedValue({
        id: 'DRAFT-1',
        folder: 'archive',
        filePath: archivedPath,
      });

      await messageHandler({ type: 'discardDraft' });

      expect(fs.existsSync(archivedPath)).toBe(true);
      fs.unlinkSync(archivedPath);
    });

    it('should delete draft even when content was typed', async () => {
      // Autosave some content first
      await messageHandler({
        type: 'autosave',
        title: 'Some content',
        description: '',
      });

      await messageHandler({ type: 'discardDraft' });

      expect(mockParser.getTask).toHaveBeenCalledWith('DRAFT-1');
      expect(mockPanel.dispose).toHaveBeenCalled();
    });
  });

  describe('create milestone', () => {
    beforeEach(async () => {
      showPanel();
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });
    });

    it('creates milestone and applies it to the draft', async () => {
      await messageHandler({ type: 'createMilestone', milestoneTitle: 'Launch' });

      expect(
        (mockWriter as unknown as { createMilestone: Mock }).createMilestone
      ).toHaveBeenCalledWith('/test/backlog', 'Launch', undefined, mockParser);
      expect(mockWriter.updateTask).toHaveBeenCalledWith(
        'DRAFT-1',
        { milestone: 'm-1' },
        mockParser
      );
      expect(mockWebview.postMessage).toHaveBeenCalledWith({
        type: 'milestoneCreated',
        id: 'm-1',
        label: 'Launch',
      });
    });
  });

  describe('panel disposal (passive close)', () => {
    it('should clear currentPanel on dispose', async () => {
      showPanel();
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });

      expect(TaskCreatePanel['currentPanel']).toBeDefined();

      disposeCallback();

      expect(TaskCreatePanel['currentPanel']).toBeUndefined();
    });

    it('should delete empty draft on passive close', async () => {
      showPanel();
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });

      // Passive close without typing anything
      disposeCallback();

      await vi.waitFor(() => {
        expect(mockParser.getTask).toHaveBeenCalledWith('DRAFT-1');
      });
    });

    it('should keep draft with content on passive close', async () => {
      showPanel();
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });

      // Type something first
      await messageHandler({
        type: 'autosave',
        title: 'My important task',
        description: '',
      });

      // Reset mock to check it's NOT called for deletion
      (mockParser.getTask as Mock).mockClear();

      disposeCallback();

      // Give a tick for async handleDispose
      await new Promise((r) => setTimeout(r, 10));

      // getTask should NOT have been called (draft kept)
      expect(mockParser.getTask).not.toHaveBeenCalled();
    });

    it('should not double-delete on intentional close (submit)', async () => {
      showPanel();
      await vi.waitFor(() => {
        expect(mockWriter.createDraft).toHaveBeenCalled();
      });

      // Submit the task
      await messageHandler({
        type: 'createTask',
        title: 'New Task',
        description: '',
      });

      (mockParser.getTask as Mock).mockClear();

      // Panel dispose fires after submit
      disposeCallback();

      await new Promise((r) => setTimeout(r, 10));

      // Should not attempt to delete — submit already handled cleanup
      expect(mockParser.getTask).not.toHaveBeenCalled();
    });
  });
});
