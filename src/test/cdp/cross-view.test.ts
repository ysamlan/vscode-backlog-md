/**
 * CDP-based cross-view E2E tests.
 *
 * These tests launch VS Code with a real extension instance and use CDP
 * to interact with multiple webviews, verifying cross-view coordination:
 *   - Kanban click -> preview update
 *   - Status change in detail -> kanban column move
 *   - View switch preserves selection
 *   - Drag-and-drop updates file on disk
 *   - Active task highlighting
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  sleep,
  cdpEval,
  cdpKeyPress,
  cdpScreenshot,
  executeCommand,
  dismissNotifications,
  resetEditorState,
} from './lib/cdp-helpers';
import { launchVsCode, closeVsCode, type VsCodeInstance } from './lib/vscode-launcher';
import {
  clickInWebview,
  clickButtonInWebview,
  getWebviewTextContent,
  queryWebviewElement,
  setSelectValueInWebview,
  dragAndDropInWebview,
  typeInWebviewContentEditable,
  typeInWebviewInput,
  getInputValueInWebview,
  isFocusInsideWebviewElement,
  getContentEditableTextInWebview,
  elementExistsInWebview,
  clearWebviewSessionCache,
} from './lib/webview-helpers';
import {
  waitForExtensionReady,
  waitForWebviewContent,
  waitForFileContent,
} from './lib/wait-helpers';
import {
  createTestWorkspace,
  resetTestWorkspace,
  cleanupTestWorkspace,
  taskFilePath,
} from './lib/test-workspace';

const SCREENSHOT_DIR = path.resolve(__dirname, '../../../.vscode-test/screenshots');
const CDP_PORT = 9340;

let instance: VsCodeInstance;
let workspacePath: string;

describe('Cross-view CDP tests', () => {
  beforeAll(async () => {
    // Create isolated workspace
    workspacePath = createTestWorkspace();
    console.log(`Test workspace: ${workspacePath}`);

    // Launch VS Code
    instance = await launchVsCode({
      workspacePath,
      cdpPort: CDP_PORT,
    });
    console.log('VS Code launched, waiting for extension...');

    // Wait for workbench and extension to fully activate
    await waitForExtensionReady(instance.cdp);
    await dismissNotifications(instance.cdp);
    console.log('Extension ready.');
  }, 90_000);

  afterAll(async () => {
    if (instance) {
      closeVsCode(instance);
    }
    if (workspacePath) {
      cleanupTestWorkspace(workspacePath);
    }
  }, 15_000);

  beforeEach(async () => {
    // Invalidate cached webview sessions (views may have refreshed)
    clearWebviewSessionCache();
    // Reset task files to original state
    resetTestWorkspace(workspacePath);
    // Close all editors, dismiss dialogs
    await resetEditorState(instance.cdp);
    await dismissNotifications(instance.cdp);
    // Trigger a refresh so the extension re-reads the reset files
    await executeCommand(instance.cdp, 'backlog.refresh');
    // Wait for the tasks webview to have content (signal-based, not blind sleep)
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });
  }, 30_000);

  afterEach(async (ctx) => {
    // On failure, capture a diagnostic screenshot
    if (ctx.task.result?.state === 'fail') {
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      const name = ctx.task.name.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
      const screenshotPath = path.join(SCREENSHOT_DIR, `${name}.png`);
      try {
        await cdpScreenshot(instance.cdp, screenshotPath);
        console.log(`Failure screenshot: ${screenshotPath}`);
      } catch {
        console.log('Failed to capture diagnostic screenshot');
      }
    }
  });

  it('clicking task in kanban updates preview panel', async () => {
    // 1. Ensure kanban is open
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    // 2. Click TASK-2 card in the tasks webview
    const clicked = await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-2"]');
    expect(clicked).toBe(true);

    // 3. Wait for preview webview to contain TASK-2 info
    const previewText = await waitForWebviewContent(instance.cdp, 'preview', 'TASK-2', {
      timeoutMs: 10_000,
    });

    // 4. Assert preview shows the correct task
    expect(previewText).toContain('TASK-2');
    expect(previewText).toContain('Implement user authentication');
  }, 30_000);

  it('status change in preview panel updates kanban', async () => {
    // 1. Open kanban view, click TASK-1 to select it
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    const clicked = await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-1"]');
    expect(clicked).toBe(true);

    // 2. Wait for preview to show TASK-1
    await waitForWebviewContent(instance.cdp, 'preview', 'TASK-1', { timeoutMs: 10_000 });

    // 3. Change status to "In Progress" via the preview panel's compact status select
    const changed = await setSelectValueInWebview(
      instance.cdp,
      'preview',
      '[data-testid="compact-status-select"]',
      'In Progress'
    );
    expect(changed).toBe(true);

    // 4. Wait for the file to be updated on disk
    const taskFile = taskFilePath(workspacePath, 'task-1 - Test-task-for-e2e.md');
    const content = await waitForFileContent(taskFile, 'status: In Progress', {
      timeoutMs: 15_000,
    });
    expect(content).toContain('status: In Progress');

    // 5. Wait for kanban to refresh and verify TASK-1 is in "In Progress" column
    const columnCheck = await waitForWebviewContent(
      instance.cdp,
      'tasks',
      (text) => {
        // The kanban should have refreshed by the time the file is written
        return text.includes('TASK-1');
      },
      { timeoutMs: 10_000 }
    );
    expect(columnCheck).toBeTruthy();

    const column = await queryWebviewElement(
      instance.cdp,
      'tasks',
      `
      const card = doc.querySelector('[data-task-id="TASK-1"]');
      if (!card) return 'card-not-found';
      const column = card.closest('.kanban-column');
      if (!column) return 'column-not-found';
      const header = column.querySelector('.column-header, .kanban-column-header, h3, h2');
      return header?.textContent ?? 'no-header';
      `
    );
    expect(String(column)).toContain('In Progress');
  }, 60_000);

  it('view switch preserves selected task in preview', async () => {
    // 1. Open kanban, select TASK-3
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    const clicked = await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-3"]');
    expect(clicked).toBe(true);

    // Verify preview shows TASK-3
    const previewBefore = await waitForWebviewContent(instance.cdp, 'preview', 'TASK-3', {
      timeoutMs: 10_000,
    });
    expect(previewBefore).toContain('TASK-3');

    // 2. Switch to list view via keybinding
    clearWebviewSessionCache();
    await executeCommand(instance.cdp, 'backlog.showListView');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    // 3. Preview should still show TASK-3
    const previewAfter = await getWebviewTextContent(instance.cdp, 'preview');
    expect(previewAfter).toContain('TASK-3');

    // 4. Switch back to kanban
    clearWebviewSessionCache();
    await executeCommand(instance.cdp, 'backlog.showKanbanView');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    // Preview should still show TASK-3
    const previewFinal = await getWebviewTextContent(instance.cdp, 'preview');
    expect(previewFinal).toContain('TASK-3');
  }, 45_000);

  it('refuses a board move after an external config upgrade to an unsupported format', async () => {
    const config = path.join(workspacePath, 'backlog', 'config.yml');
    const previous = fs.readFileSync(config, 'utf8');
    const task = taskFilePath(workspacePath, 'task-1 - Test-task-for-e2e.md');
    const original = fs.readFileSync(task, 'utf8');
    try {
      fs.writeFileSync(config, previous + '\nbacklog_data_version: v3.0.0\n');
      await executeCommand(instance.cdp, 'backlog.openKanban');
      await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-1', { timeoutMs: 10_000 });
      expect(
        await dragAndDropInWebview(
          instance.cdp,
          'tasks',
          '[data-task-id="TASK-1"]',
          '.task-list[data-status="In Progress"]'
        )
      ).toBe(true);
      await expect
        .poll(
          () =>
            cdpEval(
              instance.cdp,
              "document.body.innerText.includes('Unsupported Backlog.md data version')"
            ),
          { timeout: 10000 }
        )
        .toBe(true);
      expect(fs.readFileSync(task, 'utf8')).toBe(original);
    } finally {
      fs.writeFileSync(config, previous);
    }
  }, 45_000);

  it('switches from a root to a child with the same task ID and writes only to the child', async () => {
    const cdp = instance.cdp;
    const config = path.join(workspacePath, 'backlog/config.yml');
    const previous = fs.readFileSync(config, 'utf8');
    const original = taskFilePath(workspacePath, 'task-1 - Test-task-for-e2e.md');
    const before = fs.readFileSync(original, 'utf8');
    const child = fs.mkdtempSync(path.join(workspacePath, 'frontend-'));
    const name = path.basename(child);
    const dir = path.join(child, '.backlog');
    const task = path.join(dir, 'tasks/task-1.md');
    const pick = async (down: boolean) => {
      await executeCommand(cdp, 'backlog.selectBacklog');
      await expect
        .poll(() => cdpEval(cdp, "document.querySelector('.quick-input-widget')?.innerText"), {
          timeout: 10000,
        })
        .toContain('Frontend board');
      if (down) await cdpKeyPress(cdp, 'ArrowDown');
      await cdpKeyPress(cdp, 'Enter');
      clearWebviewSessionCache();
    };
    try {
      fs.mkdirSync(path.dirname(task), { recursive: true });
      const marker = '\nbacklog_data_version: v2.0.2\nfilesystem_only: true\n';
      fs.writeFileSync(path.join(dir, 'config.yml'), 'project_name: Frontend board' + marker);
      fs.writeFileSync(
        task,
        '---\nid: TASK-1\ntitle: Only in child\nstatus: To Do\nassignee: []\ndependencies: []\n---\n'
      );
      fs.writeFileSync(config, previous + marker + 'projects: [' + name + ']\n');
      await executeCommand(cdp, 'backlog.openKanban');
      await expect
        .poll(() => cdpEval(cdp, "document.querySelector('.statusbar')?.innerText"), {
          timeout: 12000,
        })
        .toContain('(.)');
      await waitForElement(cdp, 'tasks', '[data-task-id="TASK-1"]');
      await clickInWebview(cdp, 'tasks', '[data-task-id="TASK-1"]');
      await waitForWebviewContent(cdp, 'preview', 'TASK-1');
      await pick(true);
      await waitForWebviewContent(cdp, 'tasks', 'Only in child');
      await expect.poll(() => getWebviewTextContent(cdp, 'preview')).not.toContain('TASK-1');
      await clickInWebview(cdp, 'tasks', '[data-task-id="TASK-1"]');
      await waitForWebviewContent(cdp, 'preview', 'Only in child');
      expect(
        await setSelectValueInWebview(
          cdp,
          'preview',
          '[data-testid="compact-status-select"]',
          'In Progress'
        )
      ).toBe(true);
      await waitForFileContent(task, 'status: In Progress');
      expect(fs.readFileSync(original, 'utf8')).toBe(before);
      await pick(false);
      await waitForWebviewContent(cdp, 'tasks', 'TASK-2');
    } finally {
      fs.writeFileSync(config, previous);
      fs.rmSync(child, { recursive: true, force: true });
      clearWebviewSessionCache();
      await executeCommand(cdp, 'backlog.showKanbanView');
    }
  }, 60000);

  it('selects, reorders and moves a nested child without changing its parent', async () => {
    const { cdp } = instance;
    const config = path.join(workspacePath, 'backlog/config.yml');
    const previous = fs.readFileSync(config, 'utf8');
    const created: string[] = [];
    const add = (suffix: string, ordinal: number, parent?: string) => {
      const file = taskFilePath(workspacePath, 'task-' + suffix + '.md');
      fs.writeFileSync(
        file,
        '---\nid: TASK-' +
          suffix +
          '\ntitle: Nested ' +
          suffix +
          '\nstatus: To Do\nassignee: []\ndependencies: []\nordinal: ' +
          ordinal +
          '\n' +
          (parent ? 'parent_task_id: TASK-' + parent + '\n' : '') +
          '---\n',
        { flag: 'wx' }
      );
      created.push(file);
      return file;
    };
    const click = async (id: string) => {
      const selector = '[data-testid="' + id + '"]';
      await waitForElement(cdp, 'tasks', selector);
      expect(await clickInWebview(cdp, 'tasks', selector)).toBe(true);
    };
    try {
      fs.writeFileSync(
        config,
        previous + '\nbacklog_data_version: v2.0.2\nfilesystem_only: true\n'
      );
      const root = add('811', 1200);
      const parent = add('811.1', 2300, '811');
      const sibling = add('811.1.2', 1000, '811.1');
      const leaf = add('811.1.10', 2000, '811.1');
      const other = [root, parent, sibling];
      const readOthers = () => other.map((file) => fs.readFileSync(file, 'utf8'));
      const original = readOthers();
      await executeCommand(cdp, 'backlog.refresh');
      await executeCommand(cdp, 'backlog.openKanban');
      await click('toggle-subtasks-TASK-811');
      await click('toggle-subtasks-TASK-811.1');
      await click('task-TASK-811.1.10');
      await waitForWebviewContent(cdp, 'preview', 'Nested 811.1.10');
      const card = '[data-task-id="TASK-811.1.10"]';
      expect(await dragAndDropInWebview(cdp, 'tasks', card, '[data-task-id="TASK-811.1.2"]')).toBe(
        true
      );
      await waitForFileContent(leaf, 'ordinal: 500', { timeoutMs: 10000 });
      await waitForElement(cdp, 'tasks', card + '[data-ordinal="500"]');
      expect(
        await dragAndDropInWebview(cdp, 'tasks', card, '.task-list[data-status="In Progress"]')
      ).toBe(true);
      const saved = await waitForFileContent(leaf, 'status: In Progress', { timeoutMs: 10000 });
      expect(saved).toContain('parent_task_id: TASK-811.1');
      await waitForElement(
        cdp,
        'tasks',
        '.task-list[data-status="In Progress"] ' + card + '[data-depth="0"]'
      );
      expect(readOthers()).toEqual(original);
    } finally {
      for (const file of created) fs.rmSync(file, { force: true });
      fs.writeFileSync(config, previous);
      await executeCommand(cdp, 'backlog.refresh');
    }
  }, 45000);

  it('refreshes scoped backlinks on external edits and opens the exact local referring task', async () => {
    const cdp = instance.cdp;
    const root = path.join(workspacePath, 'backlog');
    const config = path.join(root, 'config.yml');
    const previous = fs.readFileSync(config, 'utf8');
    const file = taskFilePath(workspacePath, 'task-1 - Test-task-for-e2e.md');
    const before = fs.readFileSync(file, 'utf8');
    const child = fs.mkdtempSync(path.join(workspacePath, 'scope-'));
    const name = path.basename(child);
    const target = path.join(root, 'docs', 'backlinks.md');
    const childTask = path.join(child, 'backlog', 'tasks', 'task-1.md');
    const marker = '\nbacklog_data_version: v2.0.2\nfilesystem_only: true\n';
    const click = async (id: string) => {
      const sel = '[data-testid="' + id + '"]';
      await waitForElement(cdp, 'tasks', sel);
      expect(await clickInWebview(cdp, 'tasks', sel)).toBe(true);
    };
    try {
      fs.mkdirSync(path.dirname(childTask), { recursive: true });
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, '---\nid: doc-813\ntitle: Scoped references\n---\n\nQuick start', {
        flag: 'wx',
      });
      fs.writeFileSync(path.join(child, 'backlog/config.yml'), 'project_name: Child' + marker);
      fs.writeFileSync(
        childTask,
        before.replace(/title:.*/, 'title: Child reference') + '\n\nSee .::doc-813\n'
      );
      fs.writeFileSync(file, before + '\n\nSee DOC-0813\n');
      fs.writeFileSync(config, previous + marker + 'projects: [' + name + ']\n');
      await expect
        .poll(() => cdpEval(cdp, "document.querySelector('.statusbar')?.innerText"), {
          timeout: 12000,
        })
        .toContain('(.)');
      await executeCommand(cdp, 'backlog.openKanban');
      await click('overflow-menu-btn');
      await click('tab-docs');
      await click('doc-item-doc-813');
      await waitForWebviewContent(cdp, 'content', name.toLowerCase() + '::TASK-1');
      fs.writeFileSync(childTask, before + '\n\nOnly a local doc-813\n');
      await expect
        .poll(() => getWebviewTextContent(cdp, 'content'), { timeout: 10000 })
        .not.toContain('::TASK-1');
      fs.writeFileSync(
        childTask,
        before.replace(/title:.*/, 'title: Updated in child') + '\n\n.::doc-813\n'
      );
      await waitForWebviewContent(cdp, 'content', 'Updated in child');
      expect(await clickInWebview(cdp, 'content', '[data-testid="related-TASK-1"]')).toBe(true);
      await waitForWebviewContent(cdp, 'detail', 'TASK-1');
      expect(await getWebviewTextContent(cdp, 'detail')).not.toContain('Updated in child');
    } finally {
      fs.writeFileSync(config, previous);
      fs.writeFileSync(file, before);
      fs.rmSync(target, { force: true });
      fs.rmSync(child, { recursive: true, force: true });
      await executeCommand(cdp, 'backlog.showKanbanView');
    }
  }, 45000);

  it('opens same-named 2.x Docs by path without adopting either file', async () => {
    const cdp = instance.cdp;
    const dir = path.join(workspacePath, 'backlog');
    const config = path.join(dir, 'config.yml');
    const previous = fs.readFileSync(config, 'utf8');
    const created: string[] = [];
    const files = ['web', 'api'].map((name) => ({
      relative: name + '/README.md',
      body: '# Getting started\n\nNotes for ' + name + '\n',
    }));
    const click = async (id: string) => {
      const selector = '[data-testid="' + id + '"]';
      await waitForElement(cdp, 'tasks', selector);
      expect(await clickInWebview(cdp, 'tasks', selector)).toBe(true);
    };
    try {
      for (const { relative, body } of files) {
        const file = path.join(dir, 'docs', relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, body, { flag: 'wx' });
        created.push(file);
      }
      fs.writeFileSync(config, previous + '\nbacklog_data_version: v2.0.2\n');
      await executeCommand(cdp, 'backlog.openKanban');
      await click('overflow-menu-btn');
      await click('tab-docs');
      for (const { relative, body } of files) {
        await click('doc-item-' + relative);
        const text = await waitForWebviewContent(cdp, 'content', relative);
        expect(text).toContain(body.split('\n')[2]);
        expect(fs.readFileSync(path.join(dir, 'docs', relative), 'utf8')).toBe(body);
      }
    } finally {
      for (const file of created) fs.rmSync(file, { force: true });
      fs.writeFileSync(config, previous);
      await executeCommand(cdp, 'backlog.showKanbanView');
    }
  }, 30000);

  it('moves a 2.x final task to Completed and restores the original bytes', async () => {
    const cdp = instance.cdp;
    const dir = path.join(workspacePath, 'backlog');
    const config = path.join(dir, 'config.yml');
    const previous = fs.readFileSync(config, 'utf8');
    const name = 'task-5 - Write-API-documentation.md';
    const source = taskFilePath(workspacePath, name);
    const dest = path.join(dir, 'completed', name);
    const contents = fs.readFileSync(source, 'utf8').replace('status: Done', 'status: Released');
    const click = async (role: 'tasks' | 'preview' | 'detail', id: string) => {
      const selector = '[data-testid="' + id + '"]';
      await expect
        .poll(() => elementExistsInWebview(cdp, role, selector), { timeout: 10000 })
        .toBe(true);
      expect(await clickInWebview(cdp, role, selector)).toBe(true);
    };
    try {
      fs.writeFileSync(
        config,
        previous.replace('"Done"]', '"Done", "Released"]') + '\nbacklog_data_version: v2.0.2\n'
      );
      fs.writeFileSync(source, contents);
      await executeCommand(cdp, 'backlog.openKanban');
      await waitForWebviewContent(cdp, 'tasks', 'Released', { timeoutMs: 10000 });
      await click('tasks', 'task-TASK-5');
      await waitForWebviewContent(cdp, 'preview', 'TASK-5');
      await click('preview', 'open-full-detail-btn');
      await waitForWebviewContent(cdp, 'detail', 'TASK-5');
      await click('detail', 'archive-btn');
      await expect
        .poll(() => fs.existsSync(dest) && !fs.existsSync(source), { timeout: 10000 })
        .toBe(true);
      expect(fs.readFileSync(dest, 'utf8')).toBe(contents);
      await click('tasks', 'overflow-menu-btn');
      await click('tasks', 'tab-completed');
      await click('tasks', 'task-row-TASK-5');
      await waitForWebviewContent(cdp, 'preview', 'Completed task');
      clearWebviewSessionCache();
      await click('preview', 'open-full-detail-btn');
      await waitForWebviewContent(cdp, 'detail', 'Completed');
      await click('detail', 'restore-btn');
      await expect
        .poll(() => fs.existsSync(source) && !fs.existsSync(dest), { timeout: 10000 })
        .toBe(true);
      expect(fs.readFileSync(source, 'utf8')).toBe(contents);
    } finally {
      fs.writeFileSync(config, previous);
      await executeCommand(cdp, 'backlog.showKanbanView');
    }
  }, 60000);

  it('reviews 2.x completion and reassignment, and restores the board when cancelled', async () => {
    const cdp = instance.cdp;
    const config = path.join(workspacePath, 'backlog', 'config.yml');
    const previous = fs.readFileSync(config, 'utf8');
    const file = taskFilePath(workspacePath, 'task-1 - Test-task-for-e2e.md');
    const original = fs
      .readFileSync(file, 'utf8')
      .replace('status: To Do', "status: To Do\nassignee: ['@alice']");
    const drag = async () => {
      expect(
        await dragAndDropInWebview(
          cdp,
          'tasks',
          '[data-task-id="TASK-1"]',
          '.task-list[data-status="Done"]'
        )
      ).toBe(true);
    };
    const choose = async (text: string, answer: string) => {
      await expect
        .poll(
          () =>
            cdpEval(
              cdp,
              '(() => { const row=[...document.querySelectorAll(".notification-list-item")].find(el=>el.innerText.includes(' +
                JSON.stringify(text) +
                ')); const button=[...(row?.querySelectorAll(".monaco-button")??[])].find(el=>el.innerText.trim()===' +
                JSON.stringify(answer) +
                ');button?.click(); return !!button; })()'
            ),
          { timeout: 10000, message: text + ' ' + answer }
        )
        .toBe(true);
    };
    try {
      fs.writeFileSync(config, previous + '\nbacklog_data_version: 2\nfilesystem_only: true\n');
      fs.writeFileSync(file, original);
      await executeCommand(cdp, 'backlog.refresh');
      await executeCommand(cdp, 'backlog.openKanban');
      await waitForWebviewContent(cdp, 'tasks', 'TASK-1');
      await drag();
      await choose('Unchecked acceptance criteria 1, 2, 3', 'Cancel');
      await expect
        .poll(() =>
          elementExistsInWebview(
            cdp,
            'tasks',
            '.task-list[data-status="To Do"] [data-task-id="TASK-1"]'
          )
        )
        .toBe(true);
      expect(fs.readFileSync(file, 'utf8')).toBe(original);
      await drag();
      await choose('Unchecked acceptance criteria 1, 2, 3', 'Confirm');
      const result = await waitForFileContent(file, 'status: Done', { timeoutMs: 10000 });
      expect(result).toContain('- [ ] #1');
      expect(result.match(/from: To Do/g)).toHaveLength(1);
      await expect
        .poll(() => clickInWebview(cdp, 'tasks', '[data-testid="task-TASK-1"]'))
        .toBe(true);
      await waitForWebviewContent(cdp, 'preview', 'TASK-1');
      expect(await clickInWebview(cdp, 'preview', '[data-testid="open-full-detail-btn"]')).toBe(
        true
      );
      await waitForWebviewContent(cdp, 'detail', 'TASK-1');
      const remove = '[data-testid="remove-assignee-@alice"]';
      expect(await clickInWebview(cdp, 'detail', remove)).toBe(true);
      await choose('Assigned to @alice', 'Confirm');
      const cleared = await waitForFileContent(file, 'assignee: []', { timeoutMs: 10000 });
      expect(cleared).not.toContain('@alice');
    } finally {
      fs.writeFileSync(config, previous);
      await executeCommand(cdp, 'backlog.refresh');
    }
  }, 60000);

  it('posts questions and answers, retains drafts across tasks and handles concurrent answers', async () => {
    const { cdp } = instance;
    const config = path.join(workspacePath, 'backlog/config.yml');
    const previous = fs.readFileSync(config, 'utf8');
    const file = taskFilePath(workspacePath, 'task-1 - Test-task-for-e2e.md');
    const original = fs.readFileSync(file, 'utf8');
    const click = async (role: 'tasks' | 'preview' | 'detail', id: string) => {
      const selector = '[data-testid="' + id + '"]';
      await waitForElement(cdp, role, selector);
      expect(await clickInWebview(cdp, role, selector)).toBe(true);
    };
    const input = async (index: number, text: string) => {
      const selector = '[data-testid="question-text-' + index + '"]';
      await waitForElement(cdp, 'detail', selector);
      expect(await typeInWebviewInput(cdp, 'detail', selector, text, { delayMs: 5 })).toBe(true);
    };
    try {
      fs.writeFileSync(
        config,
        previous + '\nbacklog_data_version: v2.0.2\nfilesystem_only: true\n'
      );
      await executeCommand(cdp, 'backlog.refresh');
      await executeCommand(cdp, 'backlog.openKanban');
      await click('tasks', 'task-TASK-1');
      await click('preview', 'open-full-detail-btn');
      await click('detail', 'ask-question');
      await input(0, 'What format?');
      await click('detail', 'question-submit-0');
      await waitForFileContent(file, '> What format?');
      await click('tasks', 'needs-feedback');
      await click('tasks', 'feedback-TASK-1');
      const mark = () => elementExistsInWebview(cdp, 'tasks', '[data-testid="feedback-TASK-1"]');
      await expect.poll(() => isFocusInsideWebviewElement(cdp, 'detail', '#question-1')).toBe(true);
      await click('detail', 'answer-question-1');
      await input(1, 'Markdown.');
      await click('detail', 'question-submit-1');
      await waitForFileContent(file, '> Markdown.');
      await waitForWebviewContent(cdp, 'detail', 'Markdown.');
      await expect.poll(mark).toBe(false);
      await expect
        .poll(() => elementExistsInWebview(cdp, 'tasks', '[data-testid="task-TASK-1"]'))
        .toBe(false);
      await click('tasks', 'needs-feedback');
      await click('detail', 'ask-question');
      await input(0, 'Where?');
      await click('detail', 'question-submit-0');
      await waitForFileContent(file, '> Where?');
      await expect.poll(mark).toBe(true);
      await click('detail', 'answer-question-2');
      await input(2, 'My reply');
      await click('tasks', 'task-TASK-3');
      await waitForWebviewContent(cdp, 'detail', 'TASK-3');
      await click('tasks', 'task-TASK-1');
      const reply = () => getInputValueInWebview(cdp, 'detail', '[data-testid="question-text-2"]');
      await expect.poll(reply).toBe('My reply');
      const concurrent = fs
        .readFileSync(file, 'utf8')
        .replace('> Where?', '> Where?\n\nAnswered 2026-12-22T12:00:00Z\n\n> Another reply');
      fs.writeFileSync(file, concurrent);
      await waitForWebviewContent(cdp, 'detail', 'Another reply');
      await expect.poll(mark).toBe(false);
      expect(await reply()).toBe('My reply');
      expect(fs.readFileSync(file, 'utf8')).toBe(concurrent);
    } finally {
      fs.writeFileSync(config, previous);
      fs.writeFileSync(file, original);
      await executeCommand(cdp, 'backlog.refresh');
    }
  }, 60000);

  it('drag-and-drop in kanban updates file on disk', async () => {
    // 1. Open kanban view
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    // 2. Drag TASK-1 (To Do) to the "In Progress" column's task-list
    //    The drop handler is on .task-list[data-status="In Progress"]
    const dropped = await dragAndDropInWebview(
      instance.cdp,
      'tasks',
      '[data-task-id="TASK-1"]',
      '.task-list[data-status="In Progress"]'
    );
    expect(dropped).toBe(true);

    // 3. Wait for the file write propagation
    const taskFile = taskFilePath(workspacePath, 'task-1 - Test-task-for-e2e.md');
    const content = await waitForFileContent(taskFile, 'status: In Progress', {
      timeoutMs: 15_000,
    });
    expect(content).toContain('status: In Progress');
  }, 45_000);

  it('active task highlighting when detail panel opens', async () => {
    // 1. Open kanban, check TASK-1 does NOT have active-edited class
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    const beforeClass = await queryWebviewElement(
      instance.cdp,
      'tasks',
      `
      const card = doc.querySelector('[data-task-id="TASK-1"]');
      if (!card) return 'card-not-found';
      return card.classList.contains('active-edited') ? 'has-class' : 'no-class';
      `
    );
    expect(beforeClass).toBe('no-class');

    // 2. Select TASK-1 to show it in the preview panel
    const clicked = await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-1"]');
    expect(clicked).toBe(true);

    // Wait for preview to load
    await waitForWebviewContent(instance.cdp, 'preview', 'TASK-1', { timeoutMs: 10_000 });

    // 3. Click the "Edit" button in the preview to open the full detail panel
    const editClicked = await clickButtonInWebview(instance.cdp, 'preview', 'Edit');
    expect(editClicked).toBe(true);

    // 4. Wait for detail panel to load, then verify TASK-1 card has active-edited class
    await waitForWebviewContent(instance.cdp, 'detail', 'TASK-1', { timeoutMs: 10_000 });

    // Give the activeEditedTaskChanged message time to propagate
    const afterClass = await waitForActiveEditedClass(instance.cdp, 'TASK-1');
    expect(afterClass).toBe('has-class');
  }, 45_000);

  it('switching tasks in kanban updates both preview and open detail panel', async () => {
    // 1. Open kanban, select TASK-1, open edit panel
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-1"]');
    await waitForWebviewContent(instance.cdp, 'preview', 'TASK-1', { timeoutMs: 10_000 });

    // Open the full detail panel via the "Edit" button
    const editClicked = await clickButtonInWebview(instance.cdp, 'preview', 'Edit');
    expect(editClicked).toBe(true);

    // Wait for detail panel to show TASK-1
    await waitForWebviewContent(instance.cdp, 'detail', 'TASK-1', { timeoutMs: 10_000 });
    const detailBefore = await getWebviewTextContent(instance.cdp, 'detail');
    // Title is in an <input> so not in textContent; check the description instead
    expect(detailBefore).toContain('sample task used for e2e testing');

    // 2. Click TASK-3 in the kanban (different task)
    await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-3"]');

    // 3. Preview should update to TASK-3
    const previewAfter = await waitForWebviewContent(instance.cdp, 'preview', 'TASK-3', {
      timeoutMs: 10_000,
    });
    expect(previewAfter).toContain('TASK-3');

    // 4. Detail panel should also update to TASK-3
    //    (because TaskDetailProvider.hasActivePanel() returns true,
    //    so selectTask in TasksViewProvider also sends openTaskDetail)
    const detailAfter = await waitForWebviewContent(instance.cdp, 'detail', 'TASK-3', {
      timeoutMs: 10_000,
    });
    // Title is in an <input> so check description text instead
    expect(detailAfter).toContain('Users are not redirected to the dashboard');
  }, 60_000);

  it('description field resets when switching tasks while editing (regression)', async () => {
    // Regression test for bb2babe / f122d9a:
    // When editing description on TASK-1 and clicking TASK-3, the detail panel
    // should switch to TASK-3's description (not show TASK-1's stale content).

    // 1. Open kanban, select TASK-1, open edit panel
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-1"]');
    await waitForWebviewContent(instance.cdp, 'preview', 'TASK-1', { timeoutMs: 10_000 });

    const editClicked = await clickButtonInWebview(instance.cdp, 'preview', 'Edit');
    expect(editClicked).toBe(true);
    await waitForWebviewContent(instance.cdp, 'detail', 'TASK-1', { timeoutMs: 10_000 });

    // 2. Click the "Edit" button on the description section to enter edit mode
    const descEditClicked = await clickInWebview(
      instance.cdp,
      'detail',
      '[data-testid="edit-description-btn"]'
    );
    expect(descEditClicked).toBe(true);

    // Wait for TinyMDE contenteditable to appear (async import)
    await waitForElement(
      instance.cdp,
      'detail',
      '[data-testid="markdown-editor-content"] .TinyMDE[contenteditable]'
    );

    // 3. Type some extra text into the contenteditable editor
    const typed = await typeInWebviewContentEditable(
      instance.cdp,
      'detail',
      '[data-testid="markdown-editor-content"] .TinyMDE[contenteditable]',
      ' EXTRA TEXT SHOULD NOT PERSIST'
    );
    expect(typed).toBe(true);

    // 4. NOW click TASK-3 in the kanban (switch tasks while editing)
    await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-3"]');

    // 5. Wait for detail panel to switch to TASK-3
    const detailAfter = await waitForWebviewContent(instance.cdp, 'detail', 'TASK-3', {
      timeoutMs: 10_000,
    });

    // 6. The description should be TASK-3's description, NOT TASK-1's stale text
    expect(detailAfter).toContain('Users are not redirected to the dashboard');
    expect(detailAfter).not.toContain('EXTRA TEXT SHOULD NOT PERSIST');

    // 7. The markdown editor should NOT be visible (isEditing is reset on task switch)
    const editorStillExists = await elementExistsInWebview(
      instance.cdp,
      'detail',
      '[data-testid="markdown-editor"]'
    );
    expect(editorStillExists).toBe(false);

    // The view mode description should be visible instead
    const viewExists = await elementExistsInWebview(
      instance.cdp,
      'detail',
      '[data-testid="description-view"]'
    );
    expect(viewExists).toBe(true);
  }, 60_000);

  it('editing title in detail panel updates preview panel', async () => {
    // 1. Open kanban, click TASK-1 to show preview
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-1"]');
    await waitForWebviewContent(instance.cdp, 'preview', 'TASK-1', { timeoutMs: 10_000 });

    // 2. Open the full detail panel via the "Edit" button
    const editClicked = await clickButtonInWebview(instance.cdp, 'preview', 'Edit');
    expect(editClicked).toBe(true);
    await waitForWebviewContent(instance.cdp, 'detail', 'TASK-1', { timeoutMs: 10_000 });

    // 3. Change the title textarea value and blur to trigger save
    const newTitle = 'Updated title from detail panel';
    await queryWebviewElement(
      instance.cdp,
      'detail',
      `
      const textarea = doc.querySelector('[data-testid="title-input"]');
      if (!textarea) return 'textarea-not-found';
      const nativeSetter = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, 'value').set;
      nativeSetter.call(textarea, '${newTitle}');
      textarea.dispatchEvent(new win.Event('input', { bubbles: true }));
      textarea.dispatchEvent(new win.FocusEvent('blur', { bubbles: true }));
      return 'ok';
      `
    );

    // 4. Wait for file to be updated on disk
    const taskFile = taskFilePath(workspacePath, 'task-1 - Test-task-for-e2e.md');
    await waitForFileContent(taskFile, newTitle, { timeoutMs: 15_000 });

    // 5. Wait for preview panel to show the new title
    const previewText = await waitForWebviewContent(instance.cdp, 'preview', newTitle, {
      timeoutMs: 10_000,
    });
    expect(previewText).toContain(newTitle);
  }, 60_000);

  it('external file edit updates preview panel', async () => {
    // 1. Open kanban, click TASK-1 to show preview
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-1"]');
    const previewBefore = await waitForWebviewContent(instance.cdp, 'preview', 'TASK-1', {
      timeoutMs: 10_000,
    });
    expect(previewBefore).toContain('sample task used for e2e testing');

    // 2. Externally modify the task file description
    const taskFile = taskFilePath(workspacePath, 'task-1 - Test-task-for-e2e.md');
    const originalContent = fs.readFileSync(taskFile, 'utf-8');
    const updatedContent = originalContent.replace(
      'sample task used for e2e testing',
      'externally modified description for preview test'
    );
    fs.writeFileSync(taskFile, updatedContent);

    // 3. Wait for preview panel to show the updated description
    const previewAfter = await waitForWebviewContent(
      instance.cdp,
      'preview',
      'externally modified description for preview test',
      { timeoutMs: 15_000 }
    );
    expect(previewAfter).toContain('externally modified description for preview test');
  }, 45_000);

  it('description textarea retains focus after debounce save (regression)', async () => {
    // Regression test for 5a1c20e:
    // While typing in the description textarea, the debounce auto-save (1000ms)
    // triggers a file write + refresh cycle. The textarea should keep focus and
    // the user should remain in edit mode.

    // 1. Open kanban, select TASK-1, open edit panel
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    await clickInWebview(instance.cdp, 'tasks', '[data-task-id="TASK-1"]');
    await waitForWebviewContent(instance.cdp, 'preview', 'TASK-1', { timeoutMs: 10_000 });

    const editClicked = await clickButtonInWebview(instance.cdp, 'preview', 'Edit');
    expect(editClicked).toBe(true);
    await waitForWebviewContent(instance.cdp, 'detail', 'TASK-1', { timeoutMs: 10_000 });

    // 2. Enter description edit mode
    const descEditClicked = await clickInWebview(
      instance.cdp,
      'detail',
      '[data-testid="edit-description-btn"]'
    );
    expect(descEditClicked).toBe(true);
    // Wait for TinyMDE contenteditable to appear (async import)
    await waitForElement(
      instance.cdp,
      'detail',
      '[data-testid="markdown-editor-content"] .TinyMDE[contenteditable]'
    );

    // 3. Type some text into the contenteditable editor
    const typed = await typeInWebviewContentEditable(
      instance.cdp,
      'detail',
      '[data-testid="markdown-editor-content"] .TinyMDE[contenteditable]',
      'New description content for testing debounce'
    );
    expect(typed).toBe(true);

    // 4. Wait for debounce interval (1000ms) + file write + refresh cycle
    //    This sleep is intentional — we're testing that the debounce save
    //    does NOT disrupt focus, so we must wait for it to fire.
    await sleep(3000);

    // 5. Verify editor is STILL visible (edit mode was not exited)
    const editorStillExists = await elementExistsInWebview(
      instance.cdp,
      'detail',
      '[data-testid="markdown-editor"]'
    );
    expect(editorStillExists).toBe(true);

    // 6. Verify focus is still inside the editor
    const stillFocused = await isFocusInsideWebviewElement(
      instance.cdp,
      'detail',
      '[data-testid="markdown-editor"]'
    );
    expect(stillFocused).toBe(true);

    // 7. Verify the typed content is preserved (not reverted to original)
    const value = await getContentEditableTextInWebview(
      instance.cdp,
      'detail',
      '[data-testid="markdown-editor-content"] .TinyMDE[contenteditable]'
    );
    expect(value).toContain('New description content for testing debounce');
  }, 60_000);

  it('editor-tab board opens and stays in sync with the sidebar and disk', async () => {
    // 1. Open the sidebar board, then the editor-tab board.
    await executeCommand(instance.cdp, 'backlog.openKanban');
    await waitForWebviewContent(instance.cdp, 'tasks', 'TASK-', { timeoutMs: 10_000 });

    await executeCommand(instance.cdp, 'backlog.openTasksInEditor');
    await waitForWebviewContent(instance.cdp, 'tasksEditor', 'TASK-', { timeoutMs: 10_000 });

    // 2. The editor-tab board shows the same tasks as the sidebar.
    const editorText = await getWebviewTextContent(instance.cdp, 'tasksEditor');
    expect(editorText).toContain('Test task for e2e');

    // 3. Edit TASK-1's title on disk, then refresh.
    const taskFile = taskFilePath(workspacePath, 'task-1 - Test-task-for-e2e.md');
    const sentinel = 'Synced editor-tab title';
    const original = fs.readFileSync(taskFile, 'utf-8');
    fs.writeFileSync(taskFile, original.replace('title: Test task for e2e', `title: ${sentinel}`));
    await executeCommand(instance.cdp, 'backlog.refresh');

    // 4. BOTH the sidebar and the editor-tab board reflect the change.
    const sidebarAfter = await waitForWebviewContent(instance.cdp, 'tasks', sentinel, {
      timeoutMs: 10_000,
    });
    const editorAfter = await waitForWebviewContent(instance.cdp, 'tasksEditor', sentinel, {
      timeoutMs: 10_000,
    });
    expect(sidebarAfter).toContain(sentinel);
    expect(editorAfter).toContain(sentinel);
  }, 60_000);

  it('single-click in the editor-tab board opens the task detail', async () => {
    // 1. Open the editor-tab board.
    await executeCommand(instance.cdp, 'backlog.openTasksInEditor');
    await waitForWebviewContent(instance.cdp, 'tasksEditor', 'TASK-', { timeoutMs: 10_000 });

    // 2. Single-click a card — from the editor host this opens the detail as a
    //    tab in the board's own editor group.
    const clicked = await clickInWebview(instance.cdp, 'tasksEditor', '[data-task-id="TASK-2"]');
    expect(clicked).toBe(true);

    // 3. The full detail panel opens showing the clicked task.
    const detailText = await waitForWebviewContent(instance.cdp, 'detail', 'TASK-2', {
      timeoutMs: 10_000,
    });
    expect(detailText).toContain('TASK-2');
  }, 45_000);
});

/**
 * Wait for the active-edited class to appear on a task card in the kanban.
 * Polls because the message propagation from detail -> tasks is async.
 */
async function waitForActiveEditedClass(
  cdp: CdpClient,
  taskId: string,
  timeoutMs = 10_000
): Promise<string> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const result = await queryWebviewElement(
      cdp,
      'tasks',
      `
      const card = doc.querySelector('[data-task-id="${taskId}"]');
      if (!card) return 'card-not-found';
      return card.classList.contains('active-edited') ? 'has-class' : 'no-class';
      `
    );
    if (result === 'has-class') return 'has-class';
    await sleep(200);
  }
  return 'no-class';
}

/**
 * Wait for an element to exist in a webview.
 */
async function waitForElement(
  cdp: CdpClient,
  role: import('./lib/webview-helpers').WebviewRole,
  selector: string,
  timeoutMs = 5_000
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const exists = await elementExistsInWebview(cdp, role, selector);
    if (exists) return;
    await sleep(200);
  }
  throw new Error(`Element "${selector}" not found in webview "${role}" within ${timeoutMs}ms`);
}

// Re-export CdpClient type for inline helpers
type CdpClient = import('./lib/CdpClient').CdpClient;
