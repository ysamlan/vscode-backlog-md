import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  existsSync,
  readFileSync,
  rmSync,
  renameSync,
  symlinkSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import * as vscode from 'vscode';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';
import { isArchivedTask } from '../../core/types';
import { TasksController } from '../../providers/TasksController';
let dir: string, parser: BacklogParser;
const writer = new BacklogWriter();
const config =
  'backlog_data_version: v2.0.2\nfilesystem_only: true\nstatuses: ["New","Done","Released"]\n';
function put(folder: string, id = 'TASK-1', status = 'Released', extra = '') {
  const file = join(dir, folder, id + ' - Example.md');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    '---\nid: ' +
      id +
      '\ntitle: Example\nstatus: ' +
      status +
      '\nassignee: []\ndependencies: []\n' +
      extra +
      '---\n\n## Description\n\nKeep **all** of this.\n'
  );
  return file;
}
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'history-')), 'backlog');
  mkdirSync(dir);
  writeFileSync(join(dir, 'config.yml'), config);
  parser = new BacklogParser(dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dirname(dir), { recursive: true, force: true });
});
it('keeps a final status on the board until archiving and preserves history on restore', async () => {
  const file = put('tasks', 'TASK-1', 'New');
  await writer.updateTaskStatus('TASK-1', 'Released', parser);
  expect((await parser.getTasks())[0].status).toBe('Released');
  const bytes = readFileSync(file);
  const target = await writer.archiveTask('TASK-1', parser);
  expect(target).toBe(join(dir, 'completed', 'TASK-1 - Example.md'));
  expect(readFileSync(target)).toEqual(bytes);
  expect(await parser.getTasks()).toHaveLength(0);
  expect(await parser.getArchivedTasks()).toHaveLength(0);
  const [task] = await parser.getCompletedTasks();
  expect(task.folder).toBe('completed');
  expect(isArchivedTask(task)).toBe(true);
  await expect(writer.updateTaskStatus(task.id, 'New', parser)).rejects.toThrow(/read-only/i);
  expect(await writer.restoreArchivedTask(task.id, parser)).toBe(file);
  expect(readFileSync(file)).toEqual(bytes);
  expect(existsSync(target)).toBe(false);
});
it('separates unfinished tasks and drafts from completed history while preserving links', async () => {
  const active = put('tasks', 'TASK-1', 'Done');
  const draft = put('drafts', 'DRAFT-1', 'Draft');
  const linked = put('tasks', 'TASK-2', 'New', 'references: [TASK-1]\n');
  const bytes = readFileSync(linked);
  await writer.archiveTask('TASK-1', parser);
  await writer.archiveTask('DRAFT-1', parser);
  expect((await parser.getArchivedTasks()).map((t) => t.id).sort()).toEqual(['DRAFT-1', 'TASK-1']);
  expect(await writer.restoreArchivedTask('TASK-1', parser)).toBe(active);
  expect(await writer.restoreArchivedTask('DRAFT-1', parser)).toBe(draft);
  expect(readFileSync(linked)).toEqual(bytes);
});
it('requires completed-specific confirmation and binds it to the observed file', async () => {
  const file = put('completed');
  const task = await parser.getTask('TASK-1');
  await expect(writer.deleteTask('TASK-1', parser)).rejects.toThrow(/completed/i);
  expect(existsSync(file)).toBe(true);
  put('completed', 'TASK-1', 'New');
  await expect(
    writer.deleteTask('TASK-1', parser, { expected: task, confirmedCompleted: true })
  ).rejects.toThrow(/changed/);
  expect(existsSync(file)).toBe(true);
  const latest = await parser.getTask('TASK-1');
  await writer.deleteTask('TASK-1', parser, { expected: latest, confirmedCompleted: true });
  expect(existsSync(file)).toBe(false);
});
it.each(['drafts', 'archive/drafts'])('cleans bare task dependencies in %s', async (folder) => {
  const file = put('completed');
  const draft = put(folder, 'DRAFT-2', 'Draft');
  writeFileSync(
    draft,
    readFileSync(draft, 'utf8').replace('dependencies: []', 'dependencies: [1]')
  );
  const expected = await parser.getTask('TASK-1');
  await writer.deleteTask('TASK-1', parser, { expected, confirmedCompleted: true });
  expect(existsSync(file)).toBe(false);
  expect(readFileSync(draft, 'utf8')).toContain('dependencies: []');
});
it('protects an unmarked final archive after an explicit 2.x choice', async () => {
  writeFileSync(
    join(dir, 'config.yml'),
    'decision_statuses: [Proposed, Accepted]\nfilesystem_only: true\n'
  );
  const file = put('archive/tasks', 'TASK-1', 'Done');
  parser.format.choose('2.x');
  await expect(writer.deleteTask('TASK-1', parser)).rejects.toThrow(/completed/i);
  expect(existsSync(file)).toBe(true);
});
it('cancels the second confirmation without deleting completed work', async () => {
  const file = put('completed');
  const prompt = vi.mocked(vscode.window.showWarningMessage);
  prompt.mockResolvedValueOnce('Delete' as never).mockResolvedValueOnce(undefined);
  const host = { kind: 'sidebar' as const, isReady: () => true, postMessage: vi.fn() };
  const view = new TasksController(host, parser);
  await view.handleMessage({ type: 'deleteTask', taskId: 'TASK-1' });
  expect(prompt.mock.calls.at(-1)?.[0]).toMatch(/completed/i);
  expect(existsSync(file)).toBe(true);
});
it('refuses a move to completed during the initial deletion prompt', async () => {
  const file = put('archive/tasks');
  const moved = join(dir, 'completed', 'TASK-1 - Example.md');
  mkdirSync(dirname(moved));
  vi.mocked(vscode.window.showWarningMessage).mockImplementationOnce(async () => {
    renameSync(file, moved);
    return 'Delete' as never;
  });
  const view = new TasksController(
    { kind: 'sidebar', isReady: () => false, postMessage: vi.fn() },
    parser
  );
  await view.handleMessage({ type: 'deleteTask', taskId: 'TASK-1' });
  expect(existsSync(moved)).toBe(true);
});
it('refuses stale status, duplicate claims and occupied destinations', async () => {
  const active = put('tasks');
  const expected = await parser.getTask('TASK-1');
  put('tasks', 'TASK-1', 'Done');
  await expect(writer.archiveTask('TASK-1', parser, expected)).rejects.toThrow(/changed/);
  const duplicate = put('archive/tasks', 'TASK-001');
  await expect(writer.archiveTask('TASK-1', parser)).rejects.toThrow();
  rmSync(duplicate);
  const dest = put('archive/tasks');
  writeFileSync(dest, '---\nid: TASK-8\ntitle: Other\n---\n');
  await expect(writer.archiveTask('TASK-1', parser)).rejects.toThrow();
  expect(readFileSync(dest, 'utf8')).toContain('Other');
  expect(existsSync(active)).toBe(true);
});
it.skipIf(process.platform === 'win32')('refuses redirected destination directories', async () => {
  const file = put('tasks');
  symlinkSync(dirname(dir), join(dir, 'completed'));
  await expect(writer.archiveTask('TASK-1', parser)).rejects.toThrow();
  expect(existsSync(file)).toBe(true);
});
it('retains the 1.x archive destination and legacy completed history', async () => {
  writeFileSync(join(dir, 'config.yml'), 'project_name: Legacy\n');
  put('tasks');
  put('completed', 'TASK-2');
  expect(await writer.archiveTask('TASK-1', parser)).toContain(join('archive', 'tasks'));
  expect((await parser.getArchivedTasks()).map((t) => t.folder)).toEqual(['archive', 'archive']);
});
