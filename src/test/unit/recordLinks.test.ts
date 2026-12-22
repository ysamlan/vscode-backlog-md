import { beforeEach, afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';
import { RecordCatalog, taskLinks } from '../../core/recordLinks';

let root: string, dir: string, parser: BacklogParser;
const writer = new BacklogWriter();
function put(file: string, body: string) {
  const target = join(root, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, body);
  return target;
}
const config = 'backlog_data_version: v2.0.2\nfilesystem_only: true\n';
const decision = (id: string, extra = 'status: accepted') =>
  '---\nid: decision-' + id + '\ntitle: Plan ' + id + '\n' + extra + '\n---\n';
const library = () =>
  new RecordCatalog('api', [
    { key: '.', root, backlog: join(root, 'backlog') },
    { key: 'api', root: join(root, 'api'), backlog: dir },
  ]);
let file: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'records-'));
  dir = join(root, 'api/backlog');
  for (const prefix of ['', 'api/']) {
    put(prefix + 'backlog/config.yml', config);
    put(prefix + 'backlog/decisions/one.md', decision('01'));
  }
  put('api/backlog/docs/nested/readme.md', '# Guide');
  put('api/backlog/docs/start.md', '---\nid: doc-3\ntitle: Start\n---\n## More');
  file = put(
    'api/backlog/tasks/task-1.md',
    readFileSync(join(__dirname, 'fixtures/task-questions-2.0.5.md.txt'), 'utf8').replace(
      'ordinal: 1000',
      'references: [GromaNode, https://example.org, decision-1]\ndocumentation: [doc-3]\nordinal: 1000'
    )
  );
  parser = new BacklogParser(dir, undefined, join(root, 'api'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('resolves project keys, padding and exact paths including fragments', () => {
  const lib = library();
  expect(lib.resolve('references', '#DECISION-1')?.file).toBe(join(dir, 'decisions/one.md'));
  expect(lib.resolve('decisions', '.::decision-001#why')).toMatchObject({
    file: join(root, 'backlog/decisions/one.md'),
    fragment: 'why',
  });
  expect(lib.resolve('documentation', './nested/readme.md#here')).toMatchObject({
    file: join(dir, 'docs/nested/readme.md'),
    fragment: 'here',
  });
  expect(lib.resolve('documentation', '003')?.file).toBe(join(dir, 'docs/start.md'));
  expect(lib.resolve('references', 'doc-03#more')?.fragment).toBe('more');
  expect(lib.resolve('references', 'backlog/docs/start.md')?.record?.title).toBe('Start');
  expect(lib.resolve('references', 'https://example.org')?.url).toBe('https://example.org');
  expect(lib.resolve('references', '3')).toBeUndefined();
});
it('leaves unknown names, cross-project guesses, unsafe files and ambiguous records inert', () => {
  put('api/GromaNode', '');
  symlinkSync(join(root, 'backlog/decisions/one.md'), join(root, 'api/link.md'));
  put('api/backlog/archive/decisions/copy.md', decision('1'));
  const lib = library();
  for (const value of [
    'GromaNode',
    'bad::decision-1',
    'decision-01',
    '../backlog/decisions/one.md',
    '/etc/hosts',
    'command:abc',
    'link.md',
    'docs/start.md',
    'file:///etc/passwd',
    'https://',
    'x\n.md',
  ])
    expect(lib.resolve('references', value), value).toBeUndefined();
  expect(lib.resolve('decisions', 'decision-01')).toBeUndefined();
  expect(lib.resolve('references', 'backlog/decisions/one.md')).toBeUndefined();
});
it('keeps decisions independent of an incomplete docs inventory and never falls back for duplicate records', () => {
  put('api/backlog/docs/broken.md', '---\ntitle: [\n---\n');
  expect(library().resolve('decisions', 'decision-1')?.file).toBe(join(dir, 'decisions/one.md'));
  put('api/backlog/decisions/copy.md', decision('1'));
  expect(library().resolve('references', 'backlog/decisions/one.md')).toBeUndefined();
  put('api/backlog/decisions/broken.md', '---\nid: [\n---\n');
  expect(library().resolve('references', 'backlog/decisions/one.md')).toBeUndefined();
  expect(library().resolve('documentation', 'backlog/docs/start.md')).toBeUndefined();
});
it('distinguishes explicit file paths and ambiguous ID-or-path documentation', () => {
  put('api/Makefile', '');
  put('api/doc-3', '');
  put('api/backlog/docs/guide.md', '# Ordinary');
  put('api/backlog/docs/other.md', '---\nid: guide.md\ntitle: Managed\n---\n');
  const lib = library();
  expect(lib.resolve('references', './Makefile')?.file).toBe(join(root, 'api/Makefile'));
  expect(lib.resolve('references', './doc-3')?.file).toBe(join(root, 'api/doc-3'));
  expect(lib.resolve('documentation', 'guide.md')).toBeUndefined();
  expect(lib.resolve('documentation', './guide.md')?.file).toBe(join(dir, 'docs/guide.md'));
});
it('exposes decision state and follows a unique chain to its current record but stops at cycles', () => {
  put(
    'api/backlog/decisions/one.md',
    decision('01', 'status: superseded\nsuperseded_by: decision-2')
  );
  put(
    'api/backlog/decisions/two.md',
    decision('2', 'status: superseded\nsuperseded_by: .::decision-1')
  );
  put('api/backlog/archive/decisions/old.md', decision('3', 'status: rejected'));
  const lib = library();
  const target = lib.resolve('decisions', 'decision-1')!;
  expect(lib.successor(target)?.file).toBe(join(root, 'backlog/decisions/one.md'));
  expect(lib.resolve('decisions', 'decision-3')?.record).toMatchObject({
    status: 'rejected',
    archived: true,
  });
  put(
    'backlog/decisions/one.md',
    decision('01', 'status: superseded\nsuperseded_by: api::decision-1')
  );
  const cycle = library();
  expect(cycle.successor(cycle.resolve('decisions', 'decision-1')!)).toBeUndefined();
});
it('updates only governing links with the checked task and refuses stale, ambiguous or remote edits', async () => {
  const current = await parser.getTask('TASK-1');
  const apply = (visible: NonNullable<typeof current>, value: string | number) =>
    writer.changeDecision(parser, visible, value, library);
  await apply(current!, 'decision-01');
  let stored = await parser.getTask('TASK-1');
  expect(stored?.decisions).toEqual(['decision-01']);
  expect(stored?.documentation).toEqual(['doc-3']);
  expect(stored?.references).toEqual(current?.references);
  expect(stored?.questions).toEqual(current?.questions);
  const saved = readFileSync(file, 'utf8');
  const stale = () => new RecordCatalog('.', []);
  expect(taskLinks(stored!, stale()).writable).toBe(false);
  await expect(writer.changeDecision(parser, stored!, 0, stale)).rejects.toThrow(/project/);
  expect(readFileSync(file, 'utf8')).toBe(saved);
  await expect(apply(current!, 0)).rejects.toThrow();
  await expect(apply(stored!, 'decision-1')).rejects.toThrow();
  await expect(apply({ ...stored!, source: 'remote', branch: 'main' }, 0)).rejects.toThrow();
  await expect(apply(stored!, 'bad::decision-1')).rejects.toThrow();
  expect(readFileSync(file, 'utf8')).toBe(saved);
  await apply(stored!, 0);
  stored = await parser.getTask('TASK-1');
  expect(stored?.decisions ?? []).toEqual([]);
  expect(stored?.references).toEqual(current?.references);
  expect(readFileSync(file, 'utf8')).not.toContain('decisions:');
});
it('refuses opaque or normalized decision entries without rewriting the file', async () => {
  for (const raw of ['[decision-7, {legacy: custom}]', "['  decision-7  ', '']"]) {
    const source = '---\nid: TASK-1\ntitle: Opaque\nstatus: To Do\ndecisions: ' + raw + '\n---\n';
    writeFileSync(file, source);
    parser.invalidateTaskCache(file);
    const task = await parser.getTask('TASK-1');
    await expect(writer.changeDecision(parser, task!, 'decision-01', library)).rejects.toThrow(
      /decisions/i
    );
    expect(readFileSync(file, 'utf8')).toBe(source);
  }
});
it('keeps historic content readable without resolving against the current checkout', async () => {
  const task = await parser.getTask('TASK-1');
  const view = taskLinks({ ...task!, source: 'remote', branch: 'feature' }, library());
  expect(view.writable).toBe(false);
  expect(
    view.groups.flatMap((g) => g.items).find((item) => item.value === 'doc-3')?.target
  ).toBeUndefined();
});
