import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  renameSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import * as vscode from 'vscode';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';
import { TasksController } from '../../providers/TasksController';
import { StatusCallbackRunner } from '../../core/StatusCallbackRunner';
import type { Task } from '../../core/types';

const fixture = readFileSync(join(__dirname, 'fixtures/task-history-2.0.5.md.txt'), 'utf8');
let parser: BacklogParser, file: string, dir: string;
const config =
  'backlog_data_version: 2\nfilesystem_only: true\nstatuses: ["In Progress","Done","Released"]\n';
const agree = vi.fn(async (_prompt: string) => true);
const writer = new BacklogWriter(agree);
const read = () => readFileSync(file, 'utf8');
const task = () => parser.parseTaskContent(read(), file)!;
const save = (updates: Partial<Task>) => writer.updateTask('TASK-1', updates, parser);
const claim = () => writeFileSync(file, fixture.replace('assignee: []', "assignee: ['@alice']"));
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'confirm-')), 'backlog');
  mkdirSync(join(dir, 'tasks'), { recursive: true });
  file = join(dir, 'tasks', 'task-1 - Example.md');
  writeFileSync(file, fixture);
  writeFileSync(join(dir, 'config.yml'), config);
  parser = new BacklogParser(dir);
  agree.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dirname(dir), { recursive: true, force: true });
});
it('asks only on entering the last configured status and keeps open criteria open', async () => {
  await save({ status: 'Done' });
  expect(agree).not.toHaveBeenCalled();
  const count = task().workflowHistory!.length;
  await save({ status: 'Released' });
  expect(agree.mock.calls[0][0]).toMatch(/2, 3.*Released/);
  await save({ status: 'Released', title: 'After' });
  expect(agree).toHaveBeenCalledTimes(1);
  expect(task().workflowHistory).toHaveLength(count + 1);
  expect(task().acceptanceCriteria.map((item) => item.checked)).toEqual([true, false, false]);
});
it('uses the submitted checklist, ignores DoD and checks the resulting positions', async () => {
  await save({
    status: 'Released',
    acceptanceCriteria: '- [x] #1 Complete',
  } as unknown as Partial<Task>);
  expect(agree).not.toHaveBeenCalled();
  await save({ status: 'Done' });
  await save({
    status: 'Released',
    acceptanceCriteria: '- [ ] #7 Open\n- [x] #3 Closed',
  } as unknown as Partial<Task>);
  expect(agree.mock.calls[0][0]).toMatch(/criteria.*1.*Released/i);
});
it('checks direct promotion and creation before publishing', async () => {
  mkdirSync(join(dir, 'drafts'));
  const draft = join(dir, 'drafts', 'draft-1 - Example.md');
  renameSync(file, draft);
  writeFileSync(
    draft,
    fixture.replace('TASK-1', 'DRAFT-1').replace('status: In Progress', 'status: Released')
  );
  agree.mockResolvedValueOnce(false);
  await expect(writer.promoteDraft('DRAFT-1', parser)).rejects.toThrow(/cancel/i);
  expect(existsSync(draft)).toBe(true);
  expect(await parser.getTasks()).toHaveLength(0);
  await writer.promoteDraft('DRAFT-1', parser);
  agree.mockResolvedValueOnce(false);
  await expect(
    writer.createTask(
      dir,
      { title: 'Finish now', status: 'Released', acceptanceCriteria: ['Open'] },
      parser
    )
  ).rejects.toThrow(/cancel/i);
  expect(await parser.getTasks()).toHaveLength(1);
  expect(agree).toHaveBeenCalledTimes(3);
});
it('confirms repeated claims, reassignment and clearing even when only the holder is unchanged', async () => {
  claim();
  await save({ title: 'Changed' });
  expect(agree).not.toHaveBeenCalled();
  const oldTime = task().fieldUpdatedAt?.assignee;
  await save({ assignee: ['@alice'] });
  expect(task().fieldUpdatedAt?.assignee).not.toBe(oldTime);
  await save({ assignee: ['@bob'] });
  await save({ assignee: [] });
  expect(agree.mock.calls.map((c) => c[0])).toEqual([
    expect.stringMatching(/@alice.*@alice/),
    expect.stringMatching(/@alice.*@bob/),
    expect.stringMatching(/@bob.*remove/i),
  ]);
});
it('confirms both changes together and never writes on cancellation', async () => {
  claim();
  const old = read();
  agree.mockResolvedValueOnce(false);
  await expect(save({ status: 'Released', assignee: [] })).rejects.toThrow(/cancel/i);
  expect(agree).toHaveBeenCalledTimes(1);
  expect(agree.mock.calls[0][0]).toContain('@alice');
  expect(agree.mock.calls[0][0]).toContain('2, 3');
  expect(read()).toBe(old);
});
it('releases the locks during review and rejects a newer holder revision with the same name', async () => {
  claim();
  const second = new BacklogWriter(async () => true);
  agree.mockImplementationOnce(async () => {
    await second.updateTask('TASK-1', { assignee: ['@alice'] }, parser);
    return true;
  });
  await expect(save({ assignee: [] })).rejects.toThrow(/changed/i);
  expect(task().assignee).toEqual(['@alice']);
});
it('rejects an obsolete review even when another edit removes the need to confirm', async () => {
  agree.mockImplementationOnce(async () => {
    writeFileSync(file, fixture.replaceAll('- [ ]', '- [x]'));
    return true;
  });
  await expect(save({ status: 'Released' })).rejects.toThrow(/changed/i);
  expect(task().status).toBe('In Progress');
  expect(task().acceptanceCriteria.every((item) => item.checked)).toBe(true);
});
it('rejects a format change during review', async () => {
  agree.mockImplementationOnce(async () => {
    writeFileSync(join(dir, 'config.yml'), 'project_name: Old\n');
    return true;
  });
  await expect(save({ status: 'Released' })).rejects.toThrow(/format|changed|choose/i);
  expect(read()).toBe(fixture);
});
it('keeps the 1.x path free of confirmations', async () => {
  writeFileSync(join(dir, 'config.yml'), 'project_name: Old\n');
  writeFileSync(
    file,
    "---\nid: TASK-1\ntitle: Test\nstatus: To Do\nassignee: ['@alice']\n---\n## Acceptance Criteria\n- [ ] Pending\n"
  );
  await save({ status: 'Done', assignee: [] });
  expect(task().status).toBe('Done');
  expect(agree).not.toHaveBeenCalled();
});
it('rolls back a cancelled board drag and runs the confirmed callback exactly once', async () => {
  const host = { kind: 'sidebar' as const, isReady: () => false, postMessage: vi.fn() };
  const controller = new TasksController(host, parser);
  const callback = vi.spyOn(StatusCallbackRunner, 'run').mockResolvedValue();
  const drag = { type: 'updateTaskStatus' as const, taskId: 'TASK-1', status: 'Released' };
  vi.mocked(vscode.window.showWarningMessage).mockResolvedValueOnce(undefined);
  await controller.handleMessage(drag);
  expect(read()).toBe(fixture);
  expect(callback).not.toHaveBeenCalled();
  expect(host.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'taskUpdateError', originalStatus: 'In Progress' })
  );
  vi.mocked(vscode.window.showWarningMessage).mockResolvedValueOnce('Confirm' as never);
  await controller.handleMessage(drag);
  expect(callback).toHaveBeenCalledTimes(1);
  expect(task().status).toBe('Released');
});

it('does not publish a confirmed drop or callback when an adjacent card changed', async () => {
  const other = join(dir, 'tasks', 'task-2 - Other.md');
  const original = fixture.replace('TASK-1', 'TASK-2');
  writeFileSync(other, original);
  const controller = new TasksController(
    { kind: 'sidebar', isReady: () => false, postMessage: vi.fn() },
    parser
  );
  const callback = vi.spyOn(StatusCallbackRunner, 'run').mockResolvedValue();
  vi.mocked(vscode.window.showWarningMessage).mockImplementationOnce(async () => {
    writeFileSync(other, original.replace('ordinal: 1000', 'ordinal: 500'));
    return 'Confirm' as never;
  });
  await controller.handleMessage({
    type: 'updateTaskStatus',
    status: 'Released',
    taskId: 'TASK-1',
    additionalOrdinalUpdates: [{ taskId: 'TASK-2', ordinal: 2000 }],
  });
  expect(read()).toBe(fixture);
  expect(readFileSync(other, 'utf8')).toContain('ordinal: 500');
  expect(callback).not.toHaveBeenCalled();
});

it('preflights adjacent YAML before changing the main card', async () => {
  const other = join(dir, 'tasks', 'task-2 - Other.md');
  writeFileSync(
    other,
    '---\nid: TASK-2\ntitle: Other\nstatus: Released\nworkflow_history: malformed\n---\n'
  );
  const neighbor = await parser.getTask('TASK-2');
  await expect(
    writer.updateTask('TASK-1', { status: 'Released' }, parser, undefined, {
      drop: [{ original: neighbor!, ordinal: 100 }],
    })
  ).rejects.toThrow(/workflow_history/);
  expect(read()).toBe(fixture);
  expect(agree).not.toHaveBeenCalled();
});
