import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitBranchService } from '../../core/GitBranchService';
import { ConflictFileProvider, conflictUri } from '../../providers/ConflictFileProvider';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';
import { createDependencyLookup, resolveDependencyBlockers } from '../../core/dependencyReadiness';
let root: string;
let project: string;
let parser: BacklogParser;
const current = 'backlog_data_version: v2.0.2\n';
function configure(dir: string, config = current + 'filesystem_only: true\n') {
  const backlog = join(dir, 'backlog');
  mkdirSync(backlog, { recursive: true });
  writeFileSync(join(backlog, 'config.yml'), config);
  return new BacklogParser(backlog, undefined, dir);
}
function create(
  folder: string,
  id: string,
  name: string,
  dir = project,
  status = 'Done',
  dependencies: string[] = []
) {
  const parent = join(dir, 'backlog', folder);
  mkdirSync(parent, { recursive: true });
  const file = join(parent, id + ' - ' + name + '.md');
  writeFileSync(
    file,
    [
      '---',
      'id: ' + id,
      'title: ' + name,
      'status: ' + status,
      "created_date: '2026-12-01T00:00:00Z'",
      'dependencies: ' + JSON.stringify(dependencies),
      '---',
      '',
    ].join('\n')
  );
  return file;
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'claims-'));
  project = join(root, 'main');
  parser = configure(project);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
describe('task identity conflicts', () => {
  it('requires a prefix for ambiguous bare numbers, without flagging the explicit IDs', async () => {
    create('tasks', 'TASK-1', 'One');
    create('tasks', 'OLD-001', 'Other');
    expect(await parser.getTaskConflicts()).toEqual([]);
    expect(await parser.getTask('1')).toBeUndefined();
    expect((await parser.getTask('OLD-1'))?.title).toBe('Other');
  });
  it('invalidates an in-flight scan when a competing file appears', async () => {
    parser = configure(project, current + 'check_active_branches: true\n');
    create('tasks', 'TASK-1', 'First');
    let start!: () => void;
    const started = new Promise<void>((resolve) => (start = resolve));
    let finish!: () => void;
    const paused = new Promise<void>((resolve) => (finish = resolve));
    const scan = vi
      .spyOn(GitBranchService.prototype, 'linkedBacklogs')
      .mockImplementationOnce(async () => {
        start();
        await paused;
        return [];
      });
    const pending = parser.getTask('TASK-1');
    await started;
    parser.invalidateTaskCache(create('completed', 'TASK-1', 'Second'));
    const editing = parser.getTask('TASK-1');
    finish();
    expect(await editing).toBeUndefined();
    expect(await pending).toBeUndefined();
    scan.mockRestore();
  });
  it('includes independent committed branch claims and recognizes two related worktrees without a local task', async () => {
    parser = configure(project, current + 'check_active_branches: true\nactive_branch_days: 0\n');
    const git = (...args: string[]) =>
      execFileSync(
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
        { cwd: project }
      );
    git('init', '-q', '-b', 'main');
    git('add', 'backlog');
    git('commit', '-qm', 'initial');
    git('switch', '-qc', 'independent');
    create('tasks', 'TASK-2', 'Same');
    create('tasks', 'OLD-001', 'Legacy');
    create('tasks', 'TASK-5', 'Squash');
    git('add', 'backlog');
    git('commit', '-qm', 'second');
    git('switch', '-q', 'main');
    create('tasks', 'TASK-1', 'Current');
    create('tasks', 'TASK-5', 'Squash');
    git('add', 'backlog');
    git('commit', '-qm', 'squash');
    create('tasks', 'TASK-5', 'Squash', project, 'In Progress');
    git('add', 'backlog');
    git('commit', '-qm', 'later changes');
    create('tasks', 'TASK-2', 'Same', project, 'To Do');
    const a = join(root, 'one'),
      b = join(root, 'two');
    git('worktree', 'add', '-q', '-b', 'one', a);
    create('tasks', 'TASK-7', 'Shared', a);
    git('-C', a, 'add', 'backlog');
    git('-C', a, 'commit', '-qm', 'shared');
    git('worktree', 'add', '-q', '-b', 'two', b, 'one');
    create('tasks', 'TASK-7', 'Shared', b, 'In Progress');
    const groups = await parser.getTaskConflicts();
    expect(groups.map((g) => g.id)).toEqual(['TASK-2']);
    expect(await parser.getTask('1')).toBeUndefined();
    expect((await parser.getTask('TASK-1'))?.title).toBe('Current');
    expect(groups[0].files.map((f) => f.label).join()).toContain('independent');
    const snapshot = groups[0].files.find((file) => file.revision)!;
    const provider = new ConflictFileProvider(() => parser);
    const uri = conflictUri(snapshot);
    expect(conflictUri({ ...snapshot, path: '/other/' + snapshot.path }).path).not.toBe(uri.path);
    expect(await provider.provideTextDocumentContent(uri)).toContain('status: Done');
    expect(await parser.getTask('TASK-2')).toBeUndefined();
    git('branch', '-D', 'independent');
    await expect(provider.provideTextDocumentContent(uri)).rejects.toThrow(/conflict changed/);
  });
  it.each(['tasks', 'archive/tasks', 'completed'])(
    'guards ambiguous 2.x lookups, edits and readiness in %s',
    async (folder) => {
      const original = create('tasks', 'TASK-001.02', 'Current');
      const duplicate = create(folder, 'task-1.2', 'Other');
      create('tasks', 'TASK-2', 'Dependent', project, 'To Do', ['task-1.2']);
      const groups = await parser.getTaskConflicts();
      expect(groups.map((c) => c.id)).toEqual(['TASK-1.2']);
      expect(groups[0].files.map((f) => f.path).sort()).toEqual([original, duplicate].sort());
      expect(await parser.getTask('TASK-001.02')).toBeUndefined();
      expect(await parser.getTask('1.2')).toBeUndefined();
      const before = readFileSync(original, 'utf8');
      await expect(
        new BacklogWriter().updateTask('TASK-001.02', { title: 'Oops' }, parser)
      ).rejects.toThrow();
      expect(readFileSync(original, 'utf8')).toBe(before);
      const active = await parser.getTasks();
      expect(active.map((t) => t.id)).toEqual(['TASK-2']);
      const lookup = createDependencyLookup(active, await parser.getArchivedTasks());
      expect(resolveDependencyBlockers(active[0], lookup, ['To Do', 'Done']).unsatisfied).toEqual([
        'task-1.2',
      ]);
      rmSync(duplicate);
      expect(await parser.getTaskConflicts()).toEqual([]);
      expect((await parser.getTask('1.2'))?.title).toBe('Current');
    }
  );
  it('retains same-folder collisions before legacy deduplication and isolates projects', async () => {
    const legacy = configure(project, 'project_name: Old\n');
    create('tasks', 'TASK-3', 'One');
    create('tasks', 'TASK-3', 'Two');
    create('archive/tasks', 'task-003', 'Three');
    create('completed', 'TASK-003', 'Four');
    create('drafts', 'DRAFT-3', 'Other');
    const sibling = join(root, 'sibling');
    const clean = configure(sibling);
    create('tasks', 'TASK-3', 'One', sibling);
    expect(await clean.getTaskConflicts()).toEqual([]);
    expect(await legacy.getTasks()).toHaveLength(1);
    const conflicts = await legacy.getTaskConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].files).toHaveLength(4);
  });
  it('disambiguates independent additions from shared files in another Git worktree', async () => {
    parser = configure(project, current + 'check_active_branches: true\n');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: project });
    git('init', '-q');
    create('tasks', 'TASK-1', 'Shared');
    git('add', 'backlog');
    git(
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.org',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '-qm',
      'initial'
    );
    const other = join(root, 'other tree');
    git('worktree', 'add', '-q', '-b', 'other', other);
    create('tasks', 'TASK-1', 'Shared', other, 'In Progress');
    create('tasks', 'TASK-2', 'Same path', project, 'To Do');
    create('tasks', 'TASK-2', 'Same path', other, 'Done');
    const groups = await parser.getTaskConflicts();
    expect(groups.map((c) => c.id)).toEqual(['TASK-2']);
    expect(groups[0].files).toHaveLength(2);
    expect(await parser.getTask('TASK-2')).toBeUndefined();
    expect((await parser.getTask('TASK-1'))?.title).toBe('Shared');
    expect(
      await configure(project, current + 'filesystem_only: true\n').getTaskConflicts()
    ).toEqual([]);
  });
});
