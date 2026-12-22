import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
  rmSync,
  renameSync,
  readdirSync,
  symlinkSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { BacklogWriter, computeContentHash } from '../../core/BacklogWriter';
import { BacklogParser } from '../../core/BacklogParser';
import { GitBranchService } from '../../core/GitBranchService';
import { publishTask } from '../../core/taskLocks';

let root: string;
let project: string;
let backlog: string;
let file: string;
let parser: BacklogParser;
const writer = new BacklogWriter();
const config =
  'project_name: Coordination\nbacklog_data_version: v2.0.2\nremote_operations: false\ncheck_active_branches: true\nzero_padded_ids: 3\n';
const contents = (id: string) =>
  '---\nid: ' +
  id +
  '\ntitle: Test\nstatus: To Do\nassignee: []\nlabels: []\ndependencies: []\nordinal: 2000\n---\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 Check\n<!-- AC:END -->\n';
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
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
    { cwd: project, encoding: 'utf8' }
  ).trim();
}
function init() {
  writeFileSync(join(backlog, 'config.yml'), config);
  git('init', '-q', '-b', 'main');
  git('add', 'backlog');
  git('commit', '-qm', 'initial');
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'task-lock-'));
  project = join(root, 'checkout');
  backlog = join(project, 'backlog');
  mkdirSync(join(backlog, 'tasks'), { recursive: true });
  file = join(backlog, 'tasks', 'task-001 - Test.md');
  writeFileSync(file, contents('TASK-001'));
  writeFileSync(join(backlog, 'config.yml'), config + 'filesystem_only: true\n');
  parser = new BacklogParser(backlog, undefined, project);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});
describe('Backlog.md 2.x write coordination', () => {
  it('leaves the previous bytes and no temporary files if publication fails', () => {
    const before = readFileSync(file, 'utf8');
    expect(() =>
      publishTask(
        file,
        'New',
        () => {
          throw new Error('Checkout changed');
        },
        before
      )
    ).toThrow(/checkout/i);
    expect(() => publishTask(file, 'New', () => {})).toThrow();
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(readdirSync(join(backlog, 'tasks'))).toEqual(['task-001 - Test.md']);
  });
  it('locks drafts by the padded filename and refuses aliases claimed twice', async () => {
    const drafts = join(backlog, 'drafts');
    mkdirSync(drafts);
    const name = join(drafts, 'draft-001 - Padded.md');
    writeFileSync(name, contents('DRAFT-1'));
    const lock = join(backlog, '.locks', 'draft-draft-001');
    mkdirSync(lock, { recursive: true });
    await expect(writer.updateTask('DRAFT-1', { title: 'Stale' }, parser)).rejects.toThrow(/lock/i);
    rmSync(lock, { recursive: true });
    writeFileSync(join(drafts, 'draft-1 - Other.md'), contents('DRAFT-1'));
    await expect(writer.updateTask('DRAFT-1', { title: 'Stale' }, parser)).rejects.toThrow(
      /draft/i
    );
    expect(readFileSync(name, 'utf8')).toBe(contents('DRAFT-1'));
  });
  it('reserves a numeric filename prefix even when another tool changed the separator', async () => {
    writeFileSync(join(backlog, 'tasks', 'task-002-other.md'), contents('TASK-001'));
    expect((await writer.createTask(backlog, { title: 'Reserved' }, parser)).id).toBe('TASK-003');
  });
  it('ignores unrelated Git remotes during allocation even when the project is trusted', async () => {
    init();
    git('remote', 'add', 'other', join(root, 'unrelated'));
    writeFileSync(
      join(backlog, 'config.yml'),
      config.replace('operations: false', 'operations: true')
    );
    const trusted = new BacklogParser(backlog, undefined, project, true);
    expect((await writer.createTask(backlog, { title: 'Local' }, trusted)).id).toBe('TASK-002');
  });
  it.skipIf(process.platform === 'win32')(
    'refuses a redirected backlog instead of using an unrelated lock space',
    async () => {
      init();
      const moved = join(root, 'external');
      renameSync(backlog, moved);
      symlinkSync(moved, backlog, 'dir');
      await expect(writer.createTask(backlog, { title: 'Unsafe' }, parser)).rejects.toThrow(
        /link|redirect/i
      );
    }
  );
  it.skipIf(process.platform === 'win32')(
    'does not fall back to private locks with a broken Git marker',
    async () => {
      writeFileSync(join(backlog, 'config.yml'), config);
      symlinkSync(join(root, 'missing'), join(project, '.git'));
      await expect(writer.createTask(backlog, { title: 'Unsafe' }, parser)).rejects.toThrow(
        /git|checkout/i
      );
    }
  );
  it('rejects a malformed parent ID before computing a subtask filename', async () => {
    const parent = 'invalid/parent';
    writeFileSync(file, contents(parent));
    await expect(writer.createSubtask(parent, backlog, parser)).rejects.toThrow(/parent ID/i);
    expect(readdirSync(join(backlog, 'tasks'))).toEqual(['task-001 - Test.md']);
  });
  it('uses the owning root config when creating from just a custom directory path', async () => {
    const custom = join(project, 'data', 'backlog');
    mkdirSync(custom, { recursive: true });
    writeFileSync(
      join(project, 'backlog.config.yml'),
      config + 'backlog_directory: data/backlog\ntask_prefix: BUG\nfilesystem_only: true\n'
    );
    const created = await writer.createTask(custom, { title: 'Nested' });
    expect(created.id).toBe('BUG-001');
    expect((await writer.createSubtask('BUG-1', custom)).id).toBe('BUG-001.01');
  });
  it('honors the local CLI lock even for padded IDs and direct toggles', async () => {
    const lock = join(backlog, '.locks', 'task-task-1');
    mkdirSync(lock, { recursive: true });
    await expect(writer.updateTask('TASK-1', { title: 'Changed' }, parser)).rejects.toThrow(
      /busy|lock/i
    );
    await expect(writer.toggleChecklistItem('1', 'acceptanceCriteria', 1, parser)).rejects.toThrow(
      /busy|lock/i
    );
    expect(readFileSync(file, 'utf8')).toBe(contents('TASK-001'));
    expect(existsSync(lock)).toBe(true);
  });
  it('honors the shared Git field lock and releases its own locks on failure', async () => {
    init();
    const directory = join(project, '.git', 'backlog.md', 'locks', hash('backlog'));
    const shared = join(directory, 'fields-' + hash('TASK-1'));
    mkdirSync(shared, { recursive: true });
    await expect(writer.updateTask('TASK-001', { labels: ['test'] }, parser)).rejects.toThrow(
      /busy|lock/i
    );
    expect(existsSync(shared)).toBe(true);
    rmSync(shared, { recursive: true });
    await expect(writer.updateTask('1', { labels: ['test'] }, parser, 'stale')).rejects.toThrow(
      /modified/i
    );
    expect(readdirSync(directory)).toEqual([]);
    expect(readdirSync(join(backlog, '.locks'))).toEqual([]);
  });
  it('reserves a unique ID and board ordinal for simultaneous creates and pads nested children', async () => {
    const results = await Promise.all(
      ['First', 'Second'].map((title) => writer.createTask(backlog, { title }, parser))
    );
    expect(results.map((r) => r.id).sort()).toEqual(['TASK-002', 'TASK-003']);
    const tasks = await parser.getTasks();
    expect(tasks.map((t) => t.ordinal).sort()).toEqual([2000, 3000, 4000]);
    expect(tasks.find((t) => t.id === 'TASK-002')?.workflowHistory?.[0].status).toBe('To Do');
    const child = await writer.createSubtask('TASK-1', backlog, parser);
    expect(child.id).toBe('TASK-001.01');
    expect((await writer.createSubtask(child.id, backlog, parser)).id).toBe('TASK-001.01.01');
    expect(readdirSync(join(backlog, '.locks'))).toEqual([]);
  });
  it('reserves IDs on disk and in other worktrees, even when active branches are disabled', async () => {
    init();
    const other = join(root, 'other');
    git('worktree', 'add', '-q', '-b', 'other', other);
    mkdirSync(join(other, 'backlog', 'completed'), { recursive: true });
    writeFileSync(
      join(other, 'backlog', 'completed', 'task-007 - History.md'),
      contents('TASK-009')
    );
    mkdirSync(join(other, 'unrelated', 'backlog', 'tasks'), { recursive: true });
    writeFileSync(
      join(other, 'unrelated', 'backlog', 'tasks', 'task-200 - Other.md'),
      contents('TASK-200')
    );
    writeFileSync(join(backlog, 'config.yml'), config.replace('branches: true', 'branches: false'));
    const created = await writer.createTask(backlog, { title: 'Reserved' }, parser);
    expect(created.id).toBe('TASK-010');
    expect((await parser.getTask(created.id))?.ordinal).toBe(3000);
  });
  it('reserves both filename and stored IDs from committed branches, including uncommitted deletions', async () => {
    init();
    git('switch', '-qc', 'other');
    writeFileSync(join(backlog, 'tasks', 'task-010 - Old.md'), contents('TASK-012'));
    git('add', 'backlog');
    git('commit', '-qm', 'old');
    git('switch', '-q', 'main');
    expect((await writer.createTask(backlog, { title: 'Next' }, parser)).id).toBe('TASK-013');
    git('add', 'backlog');
    git('commit', '-qm', 'next');
    rmSync(join(backlog, 'tasks', 'task-013 - Next.md'));
    expect((await writer.createTask(backlog, { title: 'Another' }, parser)).id).toBe('TASK-014');
  });
  it('aborts allocation when a registered worktree becomes inaccessible', async () => {
    init();
    const other = join(root, 'other');
    git('worktree', 'add', '-q', '-b', 'other', other);
    renameSync(other, join(root, 'missing'));
    await expect(writer.createTask(backlog, { title: 'Unsafe' }, parser)).rejects.toThrow(
      /worktree|checkout/i
    );
    expect(readdirSync(join(backlog, 'tasks'))).toHaveLength(1);
  });
  it('refuses a replaced or renamed source after lookup without overwriting the other writer', async () => {
    init();
    const changed = contents('TASK-001').replace('title: Test', 'title: External');
    const spy = vi
      .spyOn(GitBranchService.prototype, 'readFileFromBranch')
      .mockImplementationOnce(async () => {
        writeFileSync(file, changed);
        return contents('TASK-001');
      });
    await expect(writer.updateTask('1', { title: 'Overwrite' }, parser)).rejects.toThrow(
      /changed|modified/i
    );
    expect(readFileSync(file, 'utf8')).toBe(changed);
    spy.mockImplementationOnce(async () => {
      renameSync(file, join(backlog, 'tasks', 'task-001 - Other.md'));
      return changed;
    });
    await expect(
      writer.updateTask('1', { title: 'Overwrite' }, parser, computeContentHash(changed))
    ).rejects.toThrow(/changed|modified|renamed/i);
    expect(existsSync(file)).toBe(false);
  });
  it('binds a write to the checkout even when task bytes stay the same', async () => {
    init();
    vi.spyOn(GitBranchService.prototype, 'readFileFromBranch').mockImplementationOnce(async () => {
      git('switch', '-qc', 'elsewhere');
      return contents('TASK-001');
    });
    await expect(writer.updateTask('1', { title: 'Overwrite' }, parser)).rejects.toThrow(
      /checkout/i
    );
    expect(readFileSync(file, 'utf8')).toBe(contents('TASK-001'));
  });
  it('reads a new extension task with the pinned CLI and preserves a subsequent CLI edit', async () => {
    const { id } = await writer.createTask(backlog, { title: 'Interop' }, parser);
    const cli = resolve('node_modules/.bin/backlog');
    const result = spawnSync(cli, ['task', 'edit', id, '--label', 'pinned'], {
      cwd: project,
      encoding: 'utf8',
    });
    expect(result.status, result.stderr).toBe(0);
    await writer.updateTask(id, { title: 'Edited' }, parser);
    const fromCLI = JSON.parse(
      execFileSync(cli, ['task', 'view', id, '--json'], { cwd: project, encoding: 'utf8' })
    );
    expect(fromCLI.task).toMatchObject({ title: 'Edited', labels: ['pinned'] });
  });
});
