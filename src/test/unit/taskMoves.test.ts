import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { load } from 'js-yaml';
import { BacklogWriter } from '../../core/BacklogWriter';
import { BacklogParser } from '../../core/BacklogParser';
import * as locking from '../../core/taskLocks';

let dir: string, parser: BacklogParser;
const writer = new BacklogWriter();
const config =
  'backlog_data_version: v2.0.2\nfilesystem_only: true\nzero_padded_ids: 3\nstatuses: ["Ready","Active","Done"]\ndefault_status: Ready\n';
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), 'moves-')), 'backlog');
  mkdirSync(dir);
  writeFileSync(join(dir, 'config.yml'), config);
  parser = new BacklogParser(dir);
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dirname(dir), { recursive: true, force: true });
});
const body = '\n## Description\n\nKeep TASK-1 and DRAFT-1.\n';
function put(folder: string, id: string, extra = '', name = id) {
  const file = join(dir, folder, name + ' - Title.md');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    '---\nid: ' +
      id +
      '\ntitle: Title\nstatus: Active\ncreated_date: \'2026-01-01\'\ncustom: "007"\n' +
      extra +
      '---\n' +
      body
  );
  return file;
}
const read = (file: string) => readFileSync(file, 'utf8');
const data = (file: string) => load(read(file).split('---')[1]) as Record<string, unknown>;
async function find(id: string) {
  const task = await parser.getTask(id);
  expect(task).toBeDefined();
  return task!.filePath;
}
it('remembers direct demotion status, appends both events, and retargets exact links once', async () => {
  const original = put(
    'tasks',
    'TASK-001',
    'dependencies: [1, TASK-1]\nreferences: [task-01, doc-1]\n'
  );
  put('archive/drafts', 'DRAFT-1');
  const targets = ['tasks', 'completed', 'archive/tasks', 'drafts', 'archive/drafts'].map(
    (folder, i) =>
      put(
        folder,
        (i < 3 ? 'TASK-' : 'DRAFT-') + (i + 2),
        'dependencies: [1, TASK-001, DRAFT-007]\nreferences: [task-1, TASK-01, "1", other::TASK-1, TASK-1.md, https://example.org/TASK-1, DRAFT-1]\n'
      )
  );
  const draft = await writer.demoteTask('TASK-1', parser);
  expect(draft).toBe('DRAFT-007');
  expect(existsSync(original)).toBe(false);
  const moved = data(await find(draft));
  expect(moved).toMatchObject({
    status: 'Active',
    dependencies: [],
    references: ['doc-1'],
    custom: '007',
    workflow_history: [{ from: 'Active', status: 'Draft' }],
  });
  expect(moved.updated_date).toBeUndefined();
  for (const [i, file] of targets.entries()) {
    const linked = data(file);
    expect(linked.dependencies).toEqual([draft]);
    expect(linked.references).toEqual([
      draft,
      '1',
      'other::TASK-1',
      'TASK-1.md',
      'https://example.org/TASK-1',
      'DRAFT-1',
    ]);
    expect(linked.updated_date).toBeTruthy();
    expect(!!linked.field_updated_at).toBe(i < 3);
    expect(read(file).endsWith(body)).toBe(true);
    expect(read(file)).toContain('custom: "007"');
  }
  const task = await writer.promoteDraft(draft, parser);
  expect(task).toBe('TASK-005');
  const promoted = data(await find(task));
  expect(promoted.status).toBe('Active');
  expect(promoted.workflow_history).toEqual([
    expect.objectContaining({ from: 'Active', status: 'Draft' }),
    { at: expect.any(String), status: 'Active' },
  ]);
  for (const file of targets) expect(data(file).dependencies).toEqual([task]);
});
it('applies simultaneous status edits, preserving the parent and allocating a padded subtask', async () => {
  put('tasks', 'TASK-002');
  put('tasks', 'TASK-002.01', 'parent_task_id: TASK-002\n');
  put('completed', 'TASK-002.02', 'parent_task_id: TASK-002\n');
  await writer.updateTask('TASK-2.1', { status: 'Draft', title: 'Edited' }, parser);
  expect(data(await find('DRAFT-001'))).toMatchObject({
    title: 'Edited',
    status: 'Draft',
    updated_date: expect.any(String),
  });
  await writer.updateTaskStatus('DRAFT-001', 'Ready', parser);
  expect(data(await find('TASK-002.03'))).toMatchObject({
    status: 'Ready',
    parent_task_id: 'TASK-002',
  });
});
it('creates and promotes a new draft with default status, and discards a draft without disturbing bare task links', async () => {
  put('tasks', 'TASK-1');
  const created = await writer.createDraft(dir, parser);
  expect(created.id).toBe('DRAFT-001');
  const target = put(
    'tasks',
    'TASK-2',
    'dependencies: [1, DRAFT-1]\nreferences: [TASK-1,draft-01]\n'
  );
  await writer.discardDraft(created.filePath, parser, await parser.getTask(created.id));
  expect(existsSync(created.filePath)).toBe(false);
  expect(data(target)).toMatchObject({ dependencies: [1], references: ['TASK-1'] });
  const next = await writer.createDraft(dir, parser);
  await writer.updateTask(next.id, { title: 'New task' }, parser);
  const id = await writer.promoteDraft(next.id, parser, undefined, { asNewTask: true });
  const task = data(await find(id));
  expect(task).toMatchObject({ status: 'Ready', title: 'New task' });
  expect(task.updated_date).toBeUndefined();
});
it.each(['tasks', 'completed', 'archive/tasks', 'drafts', 'archive/drafts'])(
  'refuses to orphan children in %s',
  async (folder) => {
    const source = put('tasks', 'TASK-1');
    put(folder, folder.endsWith('drafts') ? 'DRAFT-2' : 'TASK-1.1', 'parent_task_id: TASK-001\n');
    await expect(writer.demoteTask('TASK-1', parser)).rejects.toThrow(/parent|child|subtask/i);
    expect(existsSync(source)).toBe(true);
  }
);
it('refuses a missing parent, a mismatched filename and an ambiguous link holder', async () => {
  put('drafts', 'DRAFT-1', 'parent_task_id: TASK-99\n');
  await expect(writer.promoteDraft('DRAFT-1', parser)).rejects.toThrow(/parent/i);
  const source = put('tasks', 'TASK-1');
  const other = put('drafts', 'DRAFT-2', 'dependencies: [1]\n', 'DRAFT-3');
  await expect(writer.demoteTask('TASK-1', parser)).rejects.toThrow(/match|ambiguous|identity/i);
  rmSync(other);
  put('drafts', 'DRAFT-2', 'dependencies: [1]\n');
  put('archive/drafts', 'DRAFT-002');
  await expect(writer.demoteTask('TASK-1', parser)).rejects.toThrow(/claim|ambiguous/i);
  expect(existsSync(source)).toBe(true);
});
it('prevents a new dependency cycle on promotion', async () => {
  put('drafts', 'DRAFT-1', 'dependencies: [TASK-1]\n');
  put('tasks', 'TASK-1', 'dependencies: [TASK-2]\n');
  await expect(writer.promoteDraft('DRAFT-1', parser)).rejects.toThrow(/cycle|circular/i);
});
it('identifies the move and outstanding records when a link write is interrupted', async () => {
  const original = put('tasks', 'TASK-1');
  const a = put('tasks', 'TASK-2', 'references: [TASK-1]\n');
  const b = put('tasks', 'TASK-3', 'references: [TASK-1]\n');
  const publish = locking.publishTask;
  vi.spyOn(locking, 'publishTask').mockImplementation((file, ...args) => {
    if (file === b) writeFileSync(b, read(b) + 'Concurrent edit\n');
    publish(file, ...args);
  });
  await expect(writer.demoteTask('TASK-1', parser)).rejects.toThrow(
    /TASK-1.*DRAFT-001.*changed.*TASK-2.*skipped.*TASK-3/i
  );
  expect(existsSync(original)).toBe(false);
  expect(data(await find('DRAFT-001')).title).toBe('Title');
  expect(data(a).references).toEqual(['DRAFT-001']);
  expect(read(b)).toContain('Concurrent edit');
  expect(data(b).references).toEqual(['TASK-1']);
});

it('reserves filename-only draft claims with suffixes and preserves the Draft edit path', async () => {
  put('drafts', 'DRAFT-1', '', 'draft-002-other');
  put('tasks', 'TASK-1');
  expect((await writer.createDraft(dir, parser)).id).toBe('DRAFT-003');
  expect(await writer.demoteTask('TASK-1', parser)).toBe('DRAFT-004');
  await writer.updateTask('DRAFT-004', { status: 'Draft', title: 'Edited' }, parser);
  expect(data(await find('DRAFT-004'))).toMatchObject({ status: 'Draft', title: 'Edited' });
});
it('refuses legacy parent links and stale displayed status even with unchanged local bytes', async () => {
  const src = put('tasks', 'TASK-1');
  const original = await parser.getTask('TASK-1');
  await expect(
    writer.updateTask('TASK-1', { status: 'Draft' }, parser, undefined, {
      visible: { ...original!, status: 'Ready' },
    })
  ).rejects.toThrow(/displayed status/i);
  put('drafts', 'DRAFT-1', 'parent: TASK-1\n');
  await expect(writer.demoteTask('TASK-1', parser)).rejects.toThrow(/parent/i);
  expect(existsSync(src)).toBe(true);
  expect(await writer.promoteDraft('DRAFT-1', parser)).toBe('TASK-1.01');
  expect(data(await find('TASK-1.01'))).toMatchObject({
    parent: 'TASK-1',
    parent_task_id: 'TASK-1',
  });
});
it('refuses a vacated task whose shared fields are locked', async () => {
  const file = put('archive/tasks', 'TASK-1');
  const locks = await locking.TaskLocks.forProject(dir, await parser.getConfig());
  await locks.run({ fields: ['TASK-1'] }, async () => {
    await expect(writer.deleteTask('TASK-1', parser)).rejects.toThrow(/lock/i);
  });
  expect(existsSync(file)).toBe(true);
});
