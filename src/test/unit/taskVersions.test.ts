import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  renameSync,
  utimesSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BacklogParser } from '../../core/BacklogParser';
import { StatusCallbackRunner } from '../../core/StatusCallbackRunner';
import { TasksController } from '../../providers/TasksController';
import { BacklogWriter } from '../../core/BacklogWriter';
import { ConflictFileProvider, taskMarkdownUri } from '../../providers/ConflictFileProvider';
import { createDependencyLookup } from '../../core/dependencyReadiness';
let root: string, main: string, other: string, parser: BacklogParser;
const config = 'backlog_data_version: v2.0.2\nactive_branch_days: 0\n';
function git(...args: string[]) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.org',
      '-c',
      'commit.gpgSign=false',
      ...args,
    ],
    {
      cwd: main,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: '2025-04-01T12:00:00Z',
        GIT_COMMITTER_DATE: '2025-04-01T12:00:00Z',
      },
    }
  ).trim();
}
function commit() {
  git('add', '-A');
  git('commit', '-qm', 'edit');
}
const file = (id: number, dir = main) => join(dir, 'backlog', 'tasks', 'TASK-' + id + ' - Test.md');
function put(id: number, fields = '', dir = main) {
  const path = file(id, dir);
  writeFileSync(
    path,
    '---\nid: TASK-' +
      id +
      "\ntitle: Test\ncreated_date: '2025-01-01T00:00:00Z'\n" +
      fields +
      '\n---\n'
  );
}
function configure(settings = '') {
  writeFileSync(join(main, 'backlog', 'config.yml'), config + settings);
  parser = new BacklogParser(join(main, 'backlog'), undefined, main);
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'versions-'));
  main = join(root, 'main');
  other = join(root, 'other');
  mkdirSync(join(main, 'backlog', 'tasks'), { recursive: true });
  configure();
  git('init', '-q', '-b', 'main');
  put(1);
  put(2, 'dependencies: [TASK-1]');
  commit();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const board = async () =>
  (await parser.getTasksWithCrossBranch()).sort((a, b) => a.id.localeCompare(b.id));
const status =
  "status: Done\nfield_updated_at:\n  status: '2030-01-01T00:00:00.001Z'\nworkflow_history:\n  - at: '2025-01-01T00:00:00Z'\n    status: Done";
describe('Backlog.md 2.x branch reads', () => {
  it('includes the full UTC cutoff day when applying branch age', async () => {
    git('switch', '-qc', 'cutoff');
    put(3);
    commit();
    git('switch', '-q', 'main');
    writeFileSync(join(main, 'backlog', 'config.yml'), config.replace('days: 0', 'days: 1'));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2025-04-02T20:41:00Z'));
    try {
      expect(await board()).toHaveLength(3);
      clock.mockReturnValue(Date.parse('2025-04-03T00:00:00Z'));
      expect(await board()).toHaveLength(2);
    } finally {
      clock.mockRestore();
    }
  });
  it('verifies a trusted assignment against a newly published branch and refuses a failed fetch', async () => {
    const origin = join(root, 'origin.git');
    git('clone', '-q', '--bare', main, origin);
    git('remote', 'add', 'origin', origin);
    const publish = join(root, 'publisher');
    git('clone', '-q', origin, publish);
    git('-C', publish, 'switch', '-qc', 'topic');
    put(1, 'assignee: [someone]', publish);
    git('-C', publish, 'commit', '-qam', 'claim');
    git('-C', publish, 'push', '-q', 'origin', 'topic');
    const writer = new BacklogWriter();
    parser = new BacklogParser(join(main, 'backlog'), undefined, main, true);
    const before = readFileSync(file(1), 'utf8');
    const claim = () => writer.updateTask('TASK-1', { assignee: ['me'] }, parser);
    await expect(claim()).rejects.toThrow(/assignment/);
    expect((await board())[0]?.assignee).toEqual(['someone']);
    git('remote', 'set-url', 'origin', join(root, 'missing.git'));
    await expect(claim()).rejects.toThrow(/verify|fetch/);
    expect(readFileSync(file(1), 'utf8')).toEqual(before);
  });
  it('opens foreign Markdown as a versioned snapshot and refuses stale URIs', async () => {
    git('switch', '-qc', 'side');
    put(3, 'priority: high');
    commit();
    git('switch', '-q', 'main');
    const provider = new ConflictFileProvider(() => parser);
    const task = (await board())[2];
    const uri = taskMarkdownUri(task);
    expect(uri.path).not.toBe(task.filePath);
    expect(await provider.provideTextDocumentContent(uri)).toContain('priority: high');
    git('worktree', 'add', '-q', other, 'side');
    put(3, 'priority: low', other);
    const dirty = (await board())[2];
    const changed = taskMarkdownUri(dirty);
    expect(changed.path).not.toBe(file(3, other));
    expect(await provider.provideTextDocumentContent(changed)).toContain('priority: low');
    await expect(provider.provideTextDocumentContent(uri)).rejects.toThrow(/changed/);
    put(3, 'priority: medium', other);
    await expect(provider.provideTextDocumentContent(changed)).rejects.toThrow(/changed/);
  });
  it('keeps both claimants from a dirty checkout when one is unchanged', async () => {
    git('worktree', 'add', '-q', '-b', 'side', other);
    writeFileSync(
      join(other, 'backlog', 'tasks', 'TASK-001 - Duplicate.md'),
      readFileSync(file(1, other))
    );
    const conflicts = await parser.getTaskConflicts();
    expect(conflicts[0]?.id).toBe('TASK-1');
    expect(conflicts[0]?.files).toHaveLength(3);
    expect((await board()).map((t) => t.id)).toEqual(['TASK-2']);
  });
  it('respects a newer archived copy when both claims are foreign', async () => {
    git('switch', '-qc', 'side');
    put(3);
    commit();
    git('switch', '-qc', 'later');
    const dir = join(main, 'backlog', 'archive', 'tasks');
    mkdirSync(dir, { recursive: true });
    renameSync(file(3), join(dir, 'TASK-3 - Test.md'));
    git('add', '-A');
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.org',
        '-c',
        'commit.gpgSign=false',
        'commit',
        '-qm',
        'archive',
      ],
      { cwd: main, env: { ...process.env, GIT_COMMITTER_DATE: '2025-04-03T00:00:00Z' } }
    );
    git('switch', '-q', 'main');
    expect(await board()).toHaveLength(2);
  });
  it('does not collapse an added duplicate on a committed branch into a rename', async () => {
    git('switch', '-qc', 'side');
    writeFileSync(
      join(main, 'backlog', 'tasks', 'TASK-001 - Duplicate.md'),
      readFileSync(file(1), 'utf8').replace('title: Test', 'title: Second\nstatus: Done')
    );
    commit();
    git('switch', '-q', 'main');
    expect((await parser.getTaskConflicts())[0]?.files).toHaveLength(3);
    expect(await parser.getTask('TASK-1')).toBeUndefined();
  });
  it('rejects a whole drop before changing any local row when a foreign task needs an ordinal', async () => {
    git('worktree', 'add', '-q', '-b', 'side', other);
    put(3, '', other);
    const postMessage = vi.fn();
    const controller = new TasksController(
      { kind: 'sidebar', isReady: () => false, postMessage },
      parser
    );
    const before = readFileSync(file(1), 'utf8');
    const foreign = { taskId: 'TASK-3', ordinal: 100 };
    await controller.handleMessage({
      type: 'updateTaskStatus',
      taskId: 'TASK-1',
      status: 'Done',
      ordinal: 200,
      additionalOrdinalUpdates: [foreign],
    });
    expect(readFileSync(file(1), 'utf8')).toEqual(before);
    await controller.handleMessage({
      type: 'reorderTasks',
      updates: [{ taskId: 'TASK-1', ordinal: 200 }, foreign],
    });
    expect(readFileSync(file(1), 'utf8')).toEqual(before);
    expect(postMessage.mock.calls.map(([m]) => m.type)).toEqual([
      'taskUpdateError',
      'taskUpdateError',
      'taskUpdateError',
    ]);
  });
  it('walks histories without a single shared root', async () => {
    git('branch', 'original');
    git('switch', '--orphan', 'imported');
    mkdirSync(join(main, 'backlog', 'tasks'), { recursive: true });
    put(3);
    commit();
    git('switch', '-q', 'main');
    git('merge', '--allow-unrelated-histories', 'imported', '-qm', 'combine');
    git('switch', '-q', 'imported');
    put(3, 'status: In Progress');
    commit();
    git('switch', '-q', 'original');
    put(1, 'status: Done');
    commit();
    git('switch', '-q', 'main');
    expect((await board()).map((t) => t.status)).toEqual(['Done', 'To Do', 'In Progress']);
  });
  it('advances an edited label beyond a remote clock without copying its workflow', async () => {
    git('switch', '-qc', 'labels');
    put(1, status.replace('  status:', '  labels:') + '\nlabels: [remote]');
    commit();
    git('switch', '-q', 'main');
    const [visible] = await board();
    await new BacklogWriter().updateTask(
      'TASK-1',
      {
        labels: [],
        workflowHistory: visible.workflowHistory,
        fieldUpdatedAt: visible.fieldUpdatedAt,
      },
      parser,
      undefined,
      { visible }
    );
    const local = await parser.getTask('TASK-1');
    expect(local?.fieldUpdatedAt?.labels).toBe('2030-01-01T00:00:00.002Z');
    expect(local?.workflowHistory).toBeUndefined();
    expect(local?.status).toBe('To Do');
  });
  it('breaks identical foreign content ties in tip order with that source’s dependencies', async () => {
    git('switch', '-qc', 'a');
    put(3, 'dependencies: [TASK-1]');
    commit();
    git('switch', '-qc', 'b');
    put(1, 'status: Done');
    commit();
    git('switch', '-q', 'main');
    git('worktree', 'add', '-q', other, 'b');
    const tasks = await board();
    expect(tasks[2].branch).toBe('a');
    expect(createDependencyLookup(tasks, [])('TASK-1', 'TASK-3')?.status).toBe('To Do');
  });
  it('keeps a drop tied to the original project across callback delays', async () => {
    mkdirSync(join(other, 'backlog', 'tasks'), { recursive: true });
    writeFileSync(join(other, 'backlog', 'config.yml'), config + 'filesystem_only: true\n');
    put(2, '', other);
    const before = readFileSync(file(2, other), 'utf8');
    const controller = new TasksController(
      { kind: 'sidebar', isReady: () => false, postMessage: vi.fn() },
      parser
    );
    const run = vi.spyOn(StatusCallbackRunner, 'run').mockImplementationOnce(async () => {
      controller.setParser(new BacklogParser(join(other, 'backlog'), undefined, other));
    });
    try {
      await controller.handleMessage({
        type: 'updateTaskStatus',
        taskId: 'TASK-1',
        status: 'In Progress',
        ordinal: 200,
        additionalOrdinalUpdates: [{ taskId: 'TASK-2', ordinal: 100 }],
      });
      expect(run).toHaveBeenCalled();
      expect(readFileSync(file(2), 'utf8')).toContain('ordinal: 100');
      expect(readFileSync(file(2, other), 'utf8')).toEqual(before);
    } finally {
      run.mockRestore();
    }
  });
  it('combines fields, keeps history for display and advances only the edited clock', async () => {
    git('switch', '-qc', 'side');
    put(1, status + '\nassignee: [Alice]\nordinal: 500');
    commit();
    git('switch', '-q', 'main');
    put(
      1,
      'labels: [local]\nordinal: 100\nworkflow_history:\n  - at: "2024-01-01T00:00:00Z"\n    status: To Do'
    );
    commit();
    const [task, holder] = await board();
    expect(task).toMatchObject({
      ordinal: 100,
      status: 'Done',
      assignee: ['Alice'],
      labels: ['local'],
      fieldSources: { status: { branch: 'side' }, assignee: { branch: 'side' } },
    });
    expect(task.workflowHistory?.map((e) => e.status)).toEqual(['To Do', 'Done']);
    expect(createDependencyLookup([task, holder], [])('TASK-1', holder.id)?.status).toBe('To Do');
    await new BacklogWriter().updateTask('TASK-1', { status: 'To Do' }, parser, undefined, {
      visible: task,
    });
    const local = await parser.getTask('TASK-1');
    expect(local?.fieldUpdatedAt?.status).toBe('2030-01-01T00:00:00.002Z');
    expect(local?.workflowHistory?.map((e) => e.status)).toEqual(['To Do', 'To Do']);
    expect(local?.assignee).toEqual([]);
    expect((await board())[0].status).toBe('To Do');
  });
  it('uses source dependency facts and rejects stale updates and edits of foreign content', async () => {
    git('worktree', 'add', '-q', '-b', 'side', other);
    put(1, status, other);
    const [visible] = await board();
    put(1, 'status: In Progress', other);
    put(2, 'dependencies: [TASK-1]\npriority: high', other);
    put(3, 'dependencies: [TASK-1]', other);
    const tasks = await board();
    expect(tasks[1]).toMatchObject({ priority: 'high', branch: 'side', source: 'local-branch' });
    expect(createDependencyLookup(tasks, [])('TASK-1', 'TASK-2')?.status).toBe('In Progress');
    expect(tasks[2].checkoutDependency).toBeNull();
    const writer = new BacklogWriter();
    await expect(
      writer.updateTask('TASK-1', { status: 'To Do' }, parser, undefined, { visible })
    ).rejects.toThrow(/changed|refresh/i);
    await expect(writer.updateTask('TASK-2', { title: 'Local' }, parser)).rejects.toThrow(
      /read.only|branch/i
    );
    await expect(writer.updateTask('TASK-3', { title: 'Local' }, parser)).rejects.toThrow();
    expect(readFileSync(file(2), 'utf8')).toContain('title: Test');
  });
  it('follows a rename and ignores local deletions and deleted linked copies', async () => {
    git('worktree', 'add', '-q', '-b', 'side', other);
    put(1, status, other);
    put(2, 'status: Done', other);
    renameSync(file(2, other), join(other, 'backlog', 'tasks', 'TASK-2 - Renamed.md'));
    rmSync(file(1));
    expect((await board()).map((t) => [t.id, t.status])).toEqual([['TASK-2', 'Done']]);
    rmSync(join(other, 'backlog', 'tasks', 'TASK-2 - Renamed.md'));
    expect((await board())[0].status).toBe('To Do');
  });
  it('uses branch age, remote and filesystem settings, then refreshes after checkout', async () => {
    git('switch', '-qc', 'side');
    put(3);
    commit();
    git('switch', '-q', 'main');
    expect(await board()).toHaveLength(3);
    configure('check_active_branches: false');
    expect(await board()).toHaveLength(2);
    configure('filesystem_only: true');
    expect(await board()).toHaveLength(2);
    configure();
    writeFileSync(join(main, 'backlog', 'config.yml'), config.replace('days: 0', 'days: 1'));
    expect(await board()).toHaveLength(2);
    git('update-ref', 'refs/remotes/origin/side', 'side');
    git('branch', '-D', 'side');
    configure('remote_operations: false');
    expect(await board()).toHaveLength(2);
    configure();
    expect((await board())[2].source).toBe('remote');
    git('switch', '-qc', 'work', 'refs/remotes/origin/side');
    expect((await board())[2].source).not.toBe('remote');
  });
  it('attributes manual changes to their own revision, including same-second reverts', async () => {
    git('switch', '-qc', 'side');
    put(1, 'status: Done');
    commit();
    put(1);
    commit();
    git('switch', '-q', 'main');
    put(1, 'status: In Progress');
    commit();
    expect((await board())[0].status).toBe('To Do');
    put(1, 'status: Drafting');
    utimesSync(file(1), 1800000000, 1800000000);
    expect((await board())[0].status).toBe('Drafting');
  });
});
