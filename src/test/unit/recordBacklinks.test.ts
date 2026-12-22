import * as vscode from 'vscode';
import { ContentDetailProvider } from '../../providers/ContentDetailProvider';
import { vi, expect, it, beforeEach, afterEach } from 'vitest';
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
} from 'node:fs';
import { RecordDirectoryWatchers } from '../../core/RecordDirectoryWatchers';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { RecordCatalog } from '../../core/recordLinks';
import { BacklogParser } from '../../core/BacklogParser';
import { relatedRecords, recordMentions } from '../../core/recordBacklinks';

let root: string, dir: string, parser: BacklogParser;
const catalog = () =>
  new RecordCatalog('.', [
    { key: '.', root, backlog: dir },
    { key: 'api', root: join(root, 'api'), backlog: join(root, 'api/backlog') },
  ]);
function put(file: string, text: string) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}
const task = (n: number, fields = '', body = '') =>
  '---\nid: TASK-' +
  n +
  '\ntitle: Item ' +
  n +
  '\nstatus: To Do\nassignee: []\ndependencies: []\n' +
  fields +
  '\n---\n' +
  body;
const record = (id: string, fields = '', body = '') =>
  '---\nid: ' + id + '\ntitle: ' + id + '\n' + fields + '\n---\n' + body;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'links-'));
  dir = join(root, 'backlog');
  for (const base of ['', 'api/'])
    put(base + 'backlog/config.yml', 'backlog_data_version: v2.0.2\nfilesystem_only: true\n');
  parser = new BacklogParser(dir, undefined, root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
it('refreshes on record and folder changes and ignores events from replaced directories', () => {
  const refresh = vi.fn();
  const watchers = new RecordDirectoryWatchers(refresh);
  const file = put('api/backlog/tasks/task-1.md', task(1));
  const folder = dirname(file);
  const records = catalog().projects;
  try {
    watchers.sync(records);
    const original = watchers['active'].get(folder)!.watcher;
    original.emit('change', 'change', 'temporary.txt');
    expect(refresh).not.toHaveBeenCalled();
    original.emit('change', 'change', 'task-1.MD');
    original.emit('change', 'rename', 'task-1.md');
    original.emit('change', 'rename', 'tasks');
    original.emit('change', 'change', null);
    expect(refresh).toHaveBeenCalledTimes(4);

    renameSync(folder, join(root, 'old'));
    put('api/backlog/tasks/task-1.md', task(1));
    watchers.sync(records);
    const current = watchers['active'].get(folder)!.watcher;
    expect(current).not.toBe(original);
    original.emit('change', 'change', 'task-1.md');
    expect(refresh).toHaveBeenCalledTimes(4);
    current.emit('change', 'change', 'task-1.md');
    expect(refresh).toHaveBeenCalledTimes(5);
  } finally {
    watchers.sync([]);
  }
});
// Only Linux subscribes to these native watches in the extension. Other
// platforms start their own filesystem event streams asynchronously.
it.skipIf(process.platform !== 'linux')(
  'observes immediate and repeated Linux child edits even without workspace notifications',
  async () => {
    const refresh = vi.fn();
    const watchers = new RecordDirectoryWatchers(refresh);
    const file = put('api/backlog/tasks/task-1.md', task(1));
    const records = catalog().projects;
    try {
      watchers.sync(records);
      writeFileSync(file, task(1, '', 'See .::doc-1'));
      await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
      watchers.sync(records);
      refresh.mockClear();
      renameSync(put('api/backlog/tasks/new.tmp', task(1)), file);
      await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
      refresh.mockClear();
      renameSync(dirname(file), join(root, 'old'));
      put('api/backlog/tasks/task-1.md', task(1));
      await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
      watchers.sync(records);
      refresh.mockClear();
      writeFileSync(file, task(1, '', 'Another change'));
      await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
      watchers.sync(records.slice(0, 1));
      expect(watchers['active'].size).toBe(0);
    } finally {
      watchers.sync([]);
    }
  }
);
it('skips redirected directories and releases direct watches on panel close', () => {
  put('api/backlog/tasks/task-1.md', task(1));
  symlinkSync(join(root, 'api/backlog/tasks'), join(dir, 'docs'), 'dir');
  const watchers = new RecordDirectoryWatchers(vi.fn());
  try {
    watchers.sync(catalog().projects);
    expect([...watchers['active'].keys()]).toEqual([join(root, 'api/backlog/tasks')]);
  } finally {
    watchers.sync([]);
  }
  expect(watchers['active'].size).toBe(0);
});
it('matches visible 2.0.5 prose only, including qualified tokens and wiki mentions', () => {
  const md = [
    '# #doc-1, [[api::decision-01]] and .::DOC-2',
    '`doc-4` [decision-5](doc-6) [doc-7][ref]',
    '',
    '[ref]: /url',
    '',
    '~~~',
    'doc-9',
    '~~~',
    'https://host/doc-10#doc-11 www.example.org?q=doc-12 @@doc-13 édoc-14 src/doc-15.md',
    '@me::doc-16 doc-17.txt',
  ].join('\r\n');
  expect([...recordMentions(md)]).toEqual(['doc-1', 'api::decision-01', '.::DOC-2']);
});
it('deduplicates explicit links and prose by owner and ignores unrelated scope, code and archived tasks', async () => {
  const target = put('backlog/docs/start.md', record('doc-01', '', 'Self doc-1'));
  put('api/backlog/docs/start.md', record('doc-1', '', 'doc-1'));
  put('backlog/tasks/task-1.md', task(1, 'documentation: [start.md, doc-001]', 'doc-1'));
  put('backlog/tasks/task-2.md', task(2, '', 'doc-1 and DOC-01'));
  put('backlog/tasks/task-3.md', task(3, '', '[doc-1](url)'));
  put('backlog/archive/tasks/task-4.md', task(4, '', 'doc-1'));
  put('api/backlog/tasks/task-1.md', task(1, '', 'See .::doc-1'));
  put('api/backlog/tasks/task-5.md', task(5, '', 'See doc-1'));
  put('backlog/docs/other.md', '# Other\n\nSee doc-1');
  put('backlog/decisions/one.md', record('decision-1', '', '## Context\n\nDOC-1'));
  const rows = await relatedRecords(parser, catalog(), target, 'doc-01');
  expect(rows.map((r) => [r.label, r.relation]).sort()).toEqual(
    [
      ['TASK-1', 'explicit'],
      ['TASK-2', 'mention'],
      ['api::TASK-1', 'mention'],
      ['other.md', 'mention'],
      ['decision-1', 'mention'],
    ].sort()
  );
  put('backlog/docs/duplicate.md', record('doc-1'));
  expect(await relatedRecords(parser, catalog(), target, 'doc-01')).toEqual([]);
});
it('opens verified local Markdown when a worktree wins the board and refuses a changed file', async () => {
  const target = put('backlog/docs/start.md', record('doc-1'));
  const file = put('backlog/tasks/task-1.md', task(1, 'documentation: [doc-1]'));
  const library = catalog();
  const [row] = await relatedRecords(parser, library, target, 'doc-1');
  const taskInBoard = await parser.getVisibleTask(row.id);
  vi.spyOn(parser, 'getVisibleTask').mockResolvedValue({
    ...taskInBoard!,
    filePath: join(root, 'different.md'),
  });
  const provider = new ContentDetailProvider(vscode.Uri.file(root), parser);
  await provider['navigate'](row, library, 0);
  expect(vscode.commands.executeCommand).toHaveBeenCalledWith('vscode.open', vscode.Uri.file(file));
  writeFileSync(file, task(1));
  await expect(provider['navigate'](row, library, 0)).rejects.toThrow(/changed/i);
});
it('keeps a plain document local and uses its exact path', async () => {
  const target = put('backlog/docs/nested/note.md', '# Details');
  put('backlog/tasks/task-1.md', task(1, 'documentation: [nested/note.md]'));
  put('api/backlog/tasks/task-1.md', task(1, 'documentation: [nested/note.md]'));
  expect(await relatedRecords(parser, catalog(), target, '')).toMatchObject([
    { label: 'TASK-1', relation: 'explicit' },
  ]);
});
it('checks the owner and the answer pair before jumping to a cross-project source question', async () => {
  const target = put(
    'backlog/decisions/a.md',
    record('decision-1', 'source_question: api::TASK-1#q1\nanswer_promotion: p-1')
  );
  const body = readFileSync(
    join(__dirname, 'fixtures/task-questions-2.0.5.md.txt'),
    'utf8'
  ).replace('### Q2', 'Decision: .::decision-1 <!-- promotion: p-1 -->\n\n### Q2');
  put('api/backlog/tasks/task-1.md', body);
  put('backlog/tasks/task-1.md', body);
  const read = () => relatedRecords(parser, catalog(), target, 'decision-1');
  expect((await read()).filter((row) => row.relation === 'origin')).toMatchObject([
    { label: 'api::TASK-1', questionIndex: 1 },
  ]);
  put('api/backlog/tasks/task-1.md', body.replace('.::decision-1', 'decision-1'));
  expect((await read()).filter((row) => row.relation === 'origin')).toHaveLength(0);
});
it('verifies legacy moved promotions by their original owner, decision and nonempty promotion ID', async () => {
  const source = (question: string, token: string) =>
    put(
      'backlog/decisions/moved.md',
      record(
        'decision-7',
        'source_question: ' +
          question +
          '\nsource_project: api\nsource_decision: decision-01\nanswer_promotion: ' +
          token
      )
    );
  const target = source('TASK-1#q1', 'p-1');
  const body = readFileSync(
    join(__dirname, 'fixtures/task-questions-2.0.5.md.txt'),
    'utf8'
  ).replace('### Q2', 'Decision: decision-1 <!-- promotion: p-1 -->\n\n### Q2');
  put('api/backlog/tasks/task-1.md', body);
  const origins = async () =>
    (await relatedRecords(parser, catalog(), target, 'decision-7')).filter(
      (r) => r.relation === 'origin'
    );
  expect(await origins()).toMatchObject([{ label: 'api::TASK-1', questionIndex: 1 }]);
  source('TASK-1#Q1', 'p-1');
  expect(await origins()).toEqual([]);
  source('TASK-1#q1', 'p-2');
  expect(await origins()).toEqual([]);
  source('api::TASK-1#q1', 'p-1');
  expect(await origins()).toEqual([]);
});
it('refuses ambiguous bare source IDs and finds the managed heading when prose repeats Q1', async () => {
  const path = 'backlog/decisions/a.md';
  const target = put(path, record('decision-1', 'source_question: 1#q1\nanswer_promotion: p-1'));
  const body = readFileSync(join(__dirname, 'fixtures/task-questions-2.0.5.md.txt'), 'utf8')
    .replace('## Questions & answers', '### Q1\n\nExample.\n\n## Questions & answers')
    .replace('### Q2', 'Decision: decision-1 <!-- promotion: p-1 -->\n\n### Q2');
  put('backlog/tasks/task-1.md', body);
  put('backlog/tasks/bug-1.md', body.replace('TASK-1', 'BUG-1'));
  const read = async () =>
    (await relatedRecords(parser, catalog(), target, 'decision-1')).filter(
      (r) => r.relation === 'origin'
    );
  expect(await read()).toEqual([]);
  put(path, record('decision-1', 'source_question: TASK-1#q1\nanswer_promotion: p-1'));
  expect(await read()).toMatchObject([
    { label: 'TASK-1', line: body.slice(0, body.lastIndexOf('### Q1')).split('\n').length },
  ]);
});
it('links an archived direct replacement without calling it current', async () => {
  const file = put('backlog/decisions/a.md', record('decision-1', 'superseded_by: decision-2'));
  const archived = put('backlog/archive/decisions/b.md', record('decision-2'));
  expect(await relatedRecords(parser, catalog(), file, 'decision-1')).toMatchObject([
    { relation: 'successor', archived: true },
  ]);
  expect(await relatedRecords(parser, catalog(), archived, 'decision-2')).toMatchObject([
    { relation: 'predecessor' },
  ]);
});
it('follows verified promoted questions, direct predecessors and current decisions with no cyclic jumps', async () => {
  const target = put(
    'backlog/decisions/a.md',
    record(
      'decision-1',
      'source_question: TASK-1#q1\nanswer_promotion: p-1\nsuperseded_by: decision-2'
    )
  );
  const original = readFileSync(join(__dirname, 'fixtures/task-questions-2.0.5.md.txt'), 'utf8');
  const body = original.replace('### Q2', 'Decision: decision-1 <!-- promotion: p-1 -->\n\n### Q2');
  put('backlog/tasks/task-1.md', body);
  put('backlog/decisions/b.md', record('decision-2', 'superseded_by: decision-3'));
  put('backlog/decisions/c.md', record('decision-3'));
  put('backlog/decisions/d.md', record('decision-4', 'superseded_by: decision-1', 'decision-1'));
  const rows = () => relatedRecords(parser, catalog(), target, 'decision-1');
  expect(await rows()).toEqual(
    expect.arrayContaining(
      ['origin', 'predecessor', 'successor', 'current'].map((relation) =>
        expect.objectContaining({ relation })
      )
    )
  );
  expect((await rows()).find((r) => r.relation === 'origin')?.questionIndex).toBe(1);
  put('backlog/decisions/c.md', record('decision-3', 'superseded_by: decision-1'));
  put('backlog/tasks/task-1.md', body.replace('p-1', 'p-2'));
  expect(
    (await rows()).filter((r) =>
      ['origin', 'successor', 'current', 'predecessor'].includes(r.relation)
    )
  ).toEqual([]);
});
