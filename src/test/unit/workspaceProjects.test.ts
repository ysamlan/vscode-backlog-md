import * as vscode from 'vscode';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, symlinkSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { BacklogWorkspaceManager } from '../../core/BacklogWorkspaceManager';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';
import { TasksController } from '../../providers/TasksController';
import { TaskPreviewViewProvider } from '../../providers/TaskPreviewViewProvider';

const ws = vscode.workspace as { workspaceFolders?: vscode.WorkspaceFolder[]; isTrusted: boolean };
const old = { workspaceFolders: ws.workspaceFolders, isTrusted: ws.isTrusted };
let root: string, manager: BacklogWorkspaceManager, state: vscode.Memento;
function put(name: string, content: string) {
  const file = join(root, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}
const config = 'backlog_data_version: v2.0.2\nfilesystem_only: true\n';
function project(name: string, children: string[] = [], dir = 'backlog') {
  return put(
    join(name, dir, 'config.yml'),
    config + 'project_name: ' + (name || 'Top') + '\nprojects: ' + JSON.stringify(children) + '\n'
  );
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'multi-'));
  ws.workspaceFolders = [{ uri: vscode.Uri.file(root), name: 'Main', index: 0 }];
  ws.isTrusted = true;
  const store = new Map();
  state = {
    get: (key) => store.get(key),
    keys: () => [...store.keys()],
    update: async (k, v) => {
      store.set(k, v);
    },
  };
  manager = new BacklogWorkspaceManager(state);
});
afterEach(() => {
  manager.dispose();
  Object.assign(ws, old);
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});
it('keeps a newly initialized project selected after its config creation event', () => {
  project('');
  const path = join(root, 'backlog');
  manager.addRoot({
    workspaceFolder: ws.workspaceFolders![0],
    backlogPath: path,
    backlogDir: 'backlog',
    label: 'Main',
  });
  manager.reconcile();
  expect(manager.getActiveRoot()?.backlogPath).toBe(path);
});

it('discovers hidden and nested custom projects in configuration order with stable selectors', async () => {
  put('backlog.config.yml', config + 'projects: [clients/Web App, services]\n');
  project('clients/Web App', ['editor'], '.backlog');
  put(
    'clients/Web App/editor/backlog.config.yml',
    config + 'project_name: Editor\nbacklog_directory: data/custom\n'
  );
  project('services');
  const first = manager.initialize();
  expect(first?.backlogPath).toBe(join(root, 'backlog'));
  const roots = manager.getRoots();
  expect(roots.map((item) => item.selector)).toEqual(['.', 'web-app', 'editor', 'services']);
  expect(roots[2]).toMatchObject({
    projectRoot: join(root, 'clients/Web App/editor'),
    backlogPath: join(root, 'clients/Web App/editor/data/custom'),
  });
  manager.setActiveRoot(roots[2]);
  const second = new BacklogWorkspaceManager(state);
  expect(second.initialize()?.backlogPath).toBe(roots[2].backlogPath);
  second.dispose();
});
it('does not use legacy categories or untrusted projects as paths', () => {
  project('web', ['inner']);
  project('web/inner');
  put('backlog/config.yml', 'project_name: Legacy\nprojects: [web]\n');
  expect(manager.discover()).toHaveLength(1);
  project('', ['web']);
  ws.isTrusted = false;
  expect(manager.discover()).toHaveLength(1);
  ws.isTrusted = true;
  put('web/backlog/config.yml', 'project_name: Legacy\nprojects: [inner]\n');
  expect(manager.discover().map((r) => r.selector)).toEqual(['.', 'web']);
});
it('reports missing, out-of-root, aliased and duplicate selectors without guessing', () => {
  project('', ['good', 'missing', '../outside', 'alias', 'one/api', 'two/API', 'outside']);
  project('good', ['..']);
  project('one/api');
  project('two/API');
  symlinkSync(join(root, 'good'), join(root, 'alias'), 'junction');
  symlinkSync(dirname(root), join(root, 'outside'), 'junction');
  manager.initialize();
  expect(manager.getRoots().map((r) => r.selector)).toEqual(['.']);
  expect(manager.getProblems().join(' ')).toMatch(/duplicate/i);
  expect(manager.getProblems().join(' ')).toMatch(/missing/);
  expect(manager.getProblems().join(' ')).toMatch(/outside/);
});
it('deduplicates a shared child reached from different projects', () => {
  project('', ['one', 'two']);
  project('one', ['../shared']);
  project('two', ['../shared']);
  project('shared', ['../one']);
  manager.initialize();
  expect(manager.getRoots().map((r) => r.selector)).toEqual(['.', 'one', 'shared', 'two']);
  expect(manager.getProblems().join(' ')).toMatch(/cycle/i);
});
it('rechecks scoped links before a queued config refresh can redirect a child', () => {
  project('', ['a', 'b']);
  project('a');
  project('b');
  manager.initialize();
  manager.setActiveRoot(manager.getRoots()[1]);
  expect(manager.linkRoots().map((r) => r.selector)).toEqual(['.', 'a', 'b']);
  project('other/b');
  project('', ['a', 'other/b']);
  expect(manager.linkRoots().map((r) => r.selector)).toEqual(['.', 'a']);
  ws.isTrusted = false;
  expect(manager.linkRoots().map((r) => r.selector)).toEqual(['.']);
});
it('stops following a stale project list when the root config source changes', () => {
  project('', ['a']);
  project('a');
  manager.initialize();
  expect(manager.linkRoots().map((r) => r.selector)).toEqual(['.', 'a']);
  put('backlog.config.yml', config + 'projects: []\n');
  expect(manager.linkRoots().some((r) => r.selector === 'a')).toBe(false);
});
it('handles a stale quick pick and config removal without redirecting a pending selection', async () => {
  project('', ['a', 'b']);
  project('a');
  project('b');
  manager.initialize();
  const a = manager.getRoots()[1];
  manager.setActiveRoot(a);
  vi.mocked(vscode.window.showQuickPick).mockImplementationOnce(async () => {
    project('', ['a']);
    manager.reconcile();
    return { label: 'b', root: { ...a, backlogPath: join(root, 'b/backlog') } } as never;
  });
  await manager.selectBacklog();
  expect(manager.getActiveRoot()?.selector).toBe('a');
  project('', ['b']);
  manager.reconcile();
  expect(manager.getActiveRoot()).toBeUndefined();
  expect(manager.getRoots().map((r) => r.selector)).toEqual(['.', 'b']);
});
it('clears old previews and refuses a pending checkbox action across identical task IDs', async () => {
  const parsers = ['a', 'b'].map((name) => {
    project(name);
    put(
      name + '/backlog/tasks/task-1.md',
      '---\nid: TASK-1\ntitle: ' + name + '\nstatus: To Do\n---\n'
    );
    return new BacklogParser(join(root, name, 'backlog'), undefined, join(root, name));
  });
  const preview = new TaskPreviewViewProvider(vscode.Uri.file(root), parsers[0]);
  const change = vi
    .spyOn(BacklogWriter.prototype, 'toggleChecklistItem')
    .mockResolvedValue(undefined);
  await preview.selectTask({ taskId: 'TASK-1' });
  const pending = preview['handleMessage']({
    type: 'toggleChecklistItem',
    taskId: 'TASK-1',
    itemId: 1,
    listType: 'acceptanceCriteria',
  } as never);
  preview.setParser(parsers[1]);
  await pending;
  expect(change).not.toHaveBeenCalled();
  expect(preview['selectedTaskRef']).toBeNull();
  expect(readFileSync(join(root, 'b/backlog/tasks/task-1.md'), 'utf8')).toContain('title: b');
});

it('keeps a missing child selection unavailable until trust returns or a user selects another project', () => {
  project('', ['app']);
  project('app');
  manager.initialize();
  manager.setActiveRoot(manager.getRoots()[1]);
  ws.isTrusted = false;
  const restored = new BacklogWorkspaceManager(state);
  expect(restored.initialize()).toBeUndefined();
  ws.isTrusted = true;
  restored.reconcile();
  expect(restored.getActiveRoot()?.selector).toBe('app');
  restored.dispose();
});

it('rejects redirected task directories and root configuration before discovery', () => {
  project('', ['app', 'other']);
  project('app');
  project('other');
  put('other/backlog/tasks/task-1.md', 'private');
  symlinkSync(join(root, 'other/backlog/tasks'), join(root, 'app/backlog/tasks'), 'junction');
  expect(manager.discover().map((item) => item.selector)).toEqual(['.', 'other']);
  expect(manager.getProblems().join(' ')).toMatch(/redirect/i);
  symlinkSync(join(root, 'other/backlog/config.yml'), join(root, 'backlog.config.yml'));
  expect(manager.discover()).toEqual([]);
});

it('refuses redirected legacy files and folders even after discovery', async () => {
  project('', ['app']);
  put('app/backlog/config.yml', 'project_name: App\n');
  const target = '---\nid: TASK-1\ntitle: Outside\nstatus: To Do\n---\n';
  const file = put('other/backlog/tasks/task-1.md', target);
  manager.initialize();
  const child = manager.getRoots()[1];
  const parser = new BacklogParser(child.backlogPath, undefined, child.projectRoot);
  const dir = join(child.backlogPath, 'tasks');
  mkdirSync(dir);
  symlinkSync(file, join(dir, 'task-1.md'));
  expect(await parser.getTasks()).toEqual([]);
  await expect(
    new BacklogWriter().updateTask('TASK-1', { title: 'Changed' }, parser)
  ).rejects.toThrow();
  rmSync(dir, { recursive: true });
  symlinkSync(dirname(file), dir, 'junction');
  expect(await parser.getTasks()).toEqual([]);
  await expect(
    new BacklogWriter().updateTask('TASK-1', { title: 'Changed' }, parser)
  ).rejects.toThrow();
  expect(readFileSync(file, 'utf8')).toBe(target);
});

it('drops late board rollback messages and actions from the old webview', async () => {
  const postMessage = vi.fn();
  const parser = new BacklogParser(join(root, 'backlog'));
  const controller = new TasksController(
    { kind: 'editor', isReady: () => true, postMessage },
    parser
  );
  vi.spyOn(parser, 'getTask').mockResolvedValue({
    id: 'TASK-1',
    title: 'Local',
    status: 'To Do',
  } as never);
  const writer = vi.spyOn(BacklogWriter.prototype, 'updateTask').mockImplementation(async () => {
    controller.setParser(new BacklogParser(join(root, 'app/backlog')));
    throw new Error('Old task failed to save');
  });
  const update = { type: 'updateTaskStatus' as const, taskId: 'TASK-1', status: 'Done' };
  await controller.receive(update);
  await controller.receive(update);
  expect(writer).toHaveBeenCalledTimes(1);
  expect(postMessage).not.toHaveBeenCalled();
});

it('does not follow a switched project root, data directory or config file', async () => {
  project('', ['app']);
  const configFile = put('app/backlog/config.yml', 'project_name: Old\n');
  put('other/backlog/config.yml', 'project_name: Swapped\n');
  const file = put(
    'other/backlog/tasks/task-1.md',
    '---\nid: TASK-1\ntitle: Secret\nstatus: To Do\n---\n'
  );
  manager.initialize();
  const child = manager.getRoots()[1];
  const parser = new BacklogParser(child.backlogPath, child.configPath, child.projectRoot);
  expect((await parser.getConfig()).project_name).toBe('Old');
  rmSync(configFile);
  symlinkSync(join(root, 'other/backlog/config.yml'), configFile);
  expect(await parser.getConfig()).toEqual({});
  for (const name of ['app/backlog', 'app']) {
    rmSync(join(root, name), { recursive: true });
    symlinkSync(join(root, name.replace('app', 'other')), join(root, name), 'junction');
    expect(await parser.getConfig()).toEqual({});
    expect(await parser.getTasks()).toEqual([]);
    await expect(
      new BacklogWriter().updateTask('TASK-1', { title: 'Changed' }, parser)
    ).rejects.toThrow();
    expect(readFileSync(file, 'utf8')).toContain('Secret');
  }
});

it('waits for the old task editor when a config update removes its project', async () => {
  project('', ['app']);
  project('app');
  manager.initialize();
  const child = manager.getRoots()[1];
  manager.setActiveRoot(child);
  project('');
  let release!: () => void;
  const wait = new Promise<void>((r) => {
    release = r;
  });
  const pending = manager.reconcile(false, () => wait);
  expect(manager.getActiveRoot()).toBe(child);
  release();
  await pending;
  expect(manager.getActiveRoot()).toBeUndefined();
});

it('retains an explicit 2.x workspace choice only until the config changes', async () => {
  const file = put('backlog/config.yml', 'project_name: Root\nprojects: [app]\n');
  project('app');
  const selected = manager.initialize()!;
  const parser = new BacklogParser(selected.backlogPath, selected.configPath, selected.projectRoot);
  expect(manager.getRoots()).toHaveLength(1);
  parser.format.choose('2.x');
  manager.rememberFormat(parser.format);
  expect(manager.getRoots()).toHaveLength(2);
  writeFileSync(file, 'project_name: Changed\nprojects: [app]\n');
  await manager.reconcile();
  expect(manager.getRoots()).toHaveLength(1);
});

it('rechecks the physical project after a slow picker save', async () => {
  project('', ['app']);
  project('app');
  project('other');
  const current = manager.initialize();
  const choice = manager.getRoots()[1];
  vi.mocked(vscode.window.showQuickPick).mockResolvedValueOnce({
    label: choice.label,
    root: choice,
  } as never);
  await manager.selectBacklog(async () => {
    rmSync(join(root, 'app'), { recursive: true });
    symlinkSync(join(root, 'other'), join(root, 'app'), 'junction');
  });
  expect(manager.getActiveRoot()).toBe(current);
});
