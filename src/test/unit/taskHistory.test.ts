import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';
import { GitBranchService } from '../../core/GitBranchService';
import type { Task } from '../../core/types';
import { boardHistory } from '../../core/taskHistory';

const fixture = readFileSync(join(__dirname, 'fixtures/task-history-2.0.5.md.txt'), 'utf8');
const writer = new BacklogWriter();
let root: string;
let file: string;
let parser: BacklogParser;
const read = () => readFileSync(file, 'utf8');
const task = () => parser.parseTaskContent(read(), file)!;
const save = (changes: Partial<Task>, visible?: Task) =>
  writer.updateTask('TASK-1', changes, parser, undefined, { visible });
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'task-history-'));
  const dir = join(root, 'backlog');
  mkdirSync(join(dir, 'tasks'), { recursive: true });
  writeFileSync(join(dir, 'config.yml'), 'project_name: History\nbacklog_data_version: v2.0.2\n');
  file = join(dir, 'tasks', 'task-1 - History-example.md');
  writeFileSync(file, fixture);
  parser = new BacklogParser(dir, undefined, root);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

describe('2.x field times and workflow history', () => {
  it('edits a draft without writing board history or advancing its field clocks', async () => {
    const dir = join(root, 'backlog', 'drafts');
    mkdirSync(dir);
    file = join(dir, 'draft-1 - Example.md');
    writeFileSync(file, fixture.replace('id: TASK-1', 'id: DRAFT-1'));
    const initial = task();
    await writer.updateTask('DRAFT-1', { title: 'Edited' }, parser);
    await writer.toggleChecklistItem('DRAFT-1', 'acceptanceCriteria', 1, parser);
    expect(task().title).toBe('Edited');
    expect(task().status).toBe('Draft');
    expect(task().acceptanceCriteria[0].checked).toBe(false);
    expect(task().fieldUpdatedAt).toEqual(initial.fieldUpdatedAt);
    expect(task().workflowHistory).toEqual(initial.workflowHistory);
  });
  it('never queries HEAD in filesystem-only mode and retains legacy assignees', async () => {
    const readHead = vi.spyOn(GitBranchService.prototype, 'readFileFromBranch');
    writeFileSync(
      join(root, 'backlog', 'config.yml'),
      'backlog_data_version: 2\nfilesystem_only: true\n'
    );
    writeFileSync(file, fixture.replace('assignee: []', "assignees: ['@lee']"));
    await save({ title: 'Changed' });
    await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 2, parser);
    expect(readHead).not.toHaveBeenCalled();
    expect(task().assignee).toEqual(['@lee']);
  });
  it('inserts missing migrated lists in serializer order', async () => {
    writeFileSync(file, fixture.replace(/^(assignee|labels|dependencies): \[\]\n/gm, ''));
    await save({ status: 'To Do' });
    expect(read()).toContain('status: To Do\nassignee: []\ncreated_date:');
    expect(read()).toContain('labels: []\ndependencies: []\nordinal: 1000\nworkflow_history:');
  });
  it('does not overwrite an assignment changed since the displayed version', async () => {
    const visible = task();
    writeFileSync(file, fixture.replace('assignee: []', "assignee: ['@holder']"));
    await expect(save({ assignee: ['@next'] }, visible)).rejects.toThrow(/assignment/);
    expect(task().assignee).toEqual(['@holder']);
  });
  it.each(['field_updated_at', 'workflow_history'])(
    'refuses malformed %s on changes',
    async (key) => {
      const input = fixture.replace(key + ':', key + ': invalid\nbackup:');
      writeFileSync(file, input);
      await expect(save({ title: 'Changed' })).rejects.toThrow(key);
      expect(read()).toBe(input);
    }
  );
  it('preserves the exact CLI fixture on no-op and changes only ordinal for a reorder', async () => {
    const initial = task();
    expect(initial.workflowHistory?.[2]).toMatchObject({
      checked: { ac: [1] },
      unchecked: { ac: [2], dod: [1] },
    });
    expect(initial.fieldUpdatedAt?.content).toBe('2026-12-22T15:05:47.628Z');
    const before = statSync(file).mtimeMs;
    await save({
      status: initial.status,
      description: 'Example',
      title: initial.title,
      labels: [],
    });
    expect(read()).toBe(fixture);
    expect(statSync(file).mtimeMs).toBe(before);
    await save({ ordinal: 3000 });
    expect(read()).toBe(fixture.replace('ordinal: 1000', 'ordinal: 3000'));
  });
  it('advances only the requested fields monotonically, including in the same millisecond', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2025-01-01T01:02:03.987Z'));
    await save({ labels: ['one'], assignee: ['@a'] });
    await save({ labels: ['two'] });
    expect(task().fieldUpdatedAt).toEqual({
      status: '2026-12-22T15:05:47.589Z',
      content: '2026-12-22T15:05:47.628Z',
      labels: '2025-01-01T01:02:03.988Z',
      assignee: '2025-01-01T01:02:03.987Z',
    });
    await save({ priority: 'high' });
    expect(task().fieldUpdatedAt?.content).toBe('2026-12-22T15:05:47.629Z');
    expect(task().workflowHistory).toHaveLength(3);
    expect(task().updatedAt).toBe('2025-01-01T01:02:03Z');
  });
  it('combines status and duplicate checkbox flips in saved order, ignoring new or reworded items', async () => {
    await save({
      status: 'To Do',
      acceptanceCriteria: '- [ ] #9 New\n- [ ] #4 Repeat\n- [x] #1 Repeat\n- [x] #5 Retired',
      definitionOfDone: '- [x] #2 Verify',
    } as unknown as Partial<Task>);
    const t = task();
    expect(t.workflowHistory).toHaveLength(4);
    expect(t.workflowHistory?.at(-1)).toMatchObject({
      from: 'In Progress',
      status: 'To Do',
      checked: { ac: [3], dod: [1] },
      unchecked: { ac: [2] },
    });
    expect(read()).toContain('    checked: {ac: [3], dod: [1]}\n    unchecked: {ac: [2]}');
    expect(Object.keys(t.fieldUpdatedAt!)).toEqual(['status', 'content']);
    const before = read();
    await save({
      acceptanceCriteria: '- [ ] #1 New\n- [ ] #2 Repeat\n- [x] #3 Repeat\n- [x] #4 Retired',
    } as unknown as Partial<Task>);
    expect(read()).toBe(before);
  });
  it('records a toggle once, retaining decisions, unknown YAML, and CRLF', async () => {
    const foreign = '# opaque\nproject: web\ncustom: {source: hand} # retained\n';
    writeFileSync(
      file,
      fixture
        .replace('ordinal:', 'decisions:\n  - decision-3\nordinal:')
        .replace('\n---\n', '\n' + foreign + '---\n')
        .replaceAll('\n', '\r\n')
    );
    const before = task();
    await writer.toggleChecklistItem('TASK-1', 'definitionOfDone', 1, parser);
    const t = task();
    expect(t.decisions).toEqual(['decision-3']);
    expect(t.fieldUpdatedAt?.status).toBe(before.fieldUpdatedAt?.status);
    expect(t.fieldUpdatedAt?.content).not.toBe(before.fieldUpdatedAt?.content);
    expect(t.workflowHistory?.at(-1)).toMatchObject({ checked: { dod: [1] } });
    expect(read()).toContain(foreign.replaceAll('\n', '\r\n'));
    expect(read()).toContain('decisions:\r\n  - decision-3\r\nordinal:');
    expect(read()).not.toMatch(/(?<!\r)\n/);
  });
  it('uses displayed clocks and transitions without copying displayed history or fields', async () => {
    const visible = {
      ...task(),
      status: 'Done',
      labels: ['remote'],
      title: 'Branch title',
      fieldUpdatedAt: { status: '2090-01-01T00:00:00.123Z', labels: '2090-01-01T00:00:00.456Z' },
      workflowHistory: [{ at: '2024-01-01T00:00:00Z', status: 'Remote' }],
    };
    await save(
      {
        status: 'In Progress',
        labels: [],
        workflowHistory: visible.workflowHistory,
        fieldUpdatedAt: visible.fieldUpdatedAt,
      },
      visible
    );
    expect(task().fieldUpdatedAt?.status).toBe('2090-01-01T00:00:00.124Z');
    expect(task().fieldUpdatedAt?.labels).toBe('2090-01-01T00:00:00.457Z');
    expect(task().workflowHistory?.at(-1)).toMatchObject({ from: 'Done', status: 'In Progress' });
    expect(read()).not.toMatch(/Remote|Branch title/);
  });
  it('captures a manual edit at its old file time before changing a different field', async () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root });
    git('init', '-q');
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
      'fixture'
    );
    writeFileSync(file, fixture.replace('labels: []', 'labels: [manual]'));
    const manual = new Date('2027-01-01T12:34:56.789Z');
    utimesSync(file, manual, manual);
    await save({ title: 'Edited' });
    expect(task().fieldUpdatedAt?.labels).toBe(manual.toISOString());
    expect(task().workflowHistory).toHaveLength(3);
  });
  it('keeps the existing Q&A block through a real 2.x save', async () => {
    const input = readFileSync(join(__dirname, 'fixtures/task-questions-2.0.5.md.txt'), 'utf8');
    writeFileSync(file, input);
    await save({ description: 'Revised' });
    await writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, parser);
    expect(read().split('## Questions')[1]).toBe(input.split('## Questions')[1]);
    expect(task().questions).toHaveLength(2);
  });
  it.each([
    '\r\n  <!-- SECTION:DESCRIPTION:END -->\r\nImportant',
    'hello\u2028<!-- SECTION:DESCRIPTION:BEGIN -->\u2029world',
  ])('rejects trimmed or Unicode-separated reserved markers %#', async (description) => {
    await expect(save({ description })).rejects.toThrow(/reserved marker/i);
    expect(read()).toBe(fixture);
  });
  it('guards unsafe operations while the corresponding workflows are pending', async () => {
    await expect(save({ status: 'Done' })).rejects.toThrow(/acceptance/i);
    await expect(save({ status: 'Draft' })).rejects.toThrow(/2\.x/);
    await expect(save({ project: 'web' })).rejects.toThrow(/2\.x/);
    expect(read()).toBe(fixture);
    await save({ assignee: ['@one'] });
    const claimed = read();
    await expect(save({ assignee: [] })).rejects.toThrow(/assig/i);
    expect(read()).toBe(claimed);
  });
  it('appends board entries on creation and promotion, and uses the visible status on demotion', () => {
    const created = boardHistory([], 'To Do');
    const draft = boardHistory(created, 'Draft', 'Done', {
      before: { ac: [[false, 'First']], dod: [] },
      after: { ac: [[true, 'First']], dod: [] },
    });
    const promoted = boardHistory(draft, 'In Progress');
    expect(promoted).toEqual([
      { at: expect.any(String), status: 'To Do' },
      { at: expect.any(String), from: 'Done', status: 'Draft', checked: { ac: [1] } },
      { at: expect.any(String), status: 'In Progress' },
    ]);
    expect(created).toHaveLength(1);
  });
});
