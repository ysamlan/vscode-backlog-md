import { beforeEach, afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';

let root: string, dir: string, parser: BacklogParser;
const writer = new BacklogWriter();
function put(name: string, source: string) {
  const file = join(dir, 'decisions', name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
  return file;
}
const read = (file: string) => readFileSync(file, 'utf8');
const config =
  'backlog_data_version: v2.0.2\nfilesystem_only: true\ndecision_statuses: [Needs RFC, Ready for review, Adopted]\n';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'docs-'));
  dir = join(root, 'backlog');
  mkdirSync(dir);
  writeFileSync(join(dir, 'config.yml'), config);
  parser = new BacklogParser(dir);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// The CLI leaves an extra blank line after the last marker.
const cli = read(join(__dirname, 'fixtures', 'decision-2.0.5.md.txt')) + '\n';
const provenance =
  'source_question: TASK-1#q1\nanswer_promotion: p-1\nsource_project: web\nsource_decision: decision-5\npromotion_pending: {sourceHash: abc, sourceFile: file.md}\nsuperseded_by: decision-2\nfuture: "007" # retain\n';
const source = cli.replace('status: Needs RFC\n', 'status: Previous\n' + provenance);
it('matches the pinned CLI and keeps a marked no-op byte identical', async () => {
  put('README.md', '# Ordinary note');
  const file = put('Use-Markdown.md', cli);
  expect(await parser.getDecisionStatuses()).toEqual(['Needs RFC', 'Ready for review', 'Adopted']);
  expect(await parser.getDecision('DECISION-001')).toMatchObject({
    id: 'decision-1',
    title: 'Use Markdown',
    status: 'Needs RFC',
    decision: 'Default to Markdown.',
  });
  await writer.updateDecision(
    '1',
    { status: 'needsrfc', decision: 'Default to Markdown.' },
    parser
  );
  expect(read(file)).toBe(cli);
  await writer.updateDecision('1', { status: 'readyforREVIEW' }, parser);
  expect((await parser.getDecision('1'))?.status).toBe('Ready for review');
});
it('creates title-only names with suffixes, using configured defaults and reserved IDs', async () => {
  put('../archive/decisions/out.md', cli);
  const rec = await writer.createDecision(
    dir,
    'Use Markdown',
    { decision: 'Default to Markdown.' },
    parser
  );
  expect(rec).toEqual({ id: 'decision-2', filePath: join(dir, 'decisions', 'Use-Markdown.md') });
  expect(read(rec.filePath)).not.toMatch(/updated_date|Alternatives/);
  expect(await parser.getDecision('2')).toMatchObject({
    status: 'Needs RFC',
    decision: 'Default to Markdown.',
  });
  writeFileSync(join(dir, 'config.yml'), config.replace('Ready for review', 'Proposed'));
  const rec2 = await writer.createDecision(dir, 'Use Markdown', {}, parser);
  expect(rec2.filePath).toMatch(/Use-Markdown-2\.md$/);
  expect((await parser.getDecision('3'))?.status).toBe('Proposed');
  const first = await writer.createDocument(dir, 'Use Markdown', {}, parser);
  const next = await writer.createDocument(dir, 'Use Markdown', {}, parser);
  expect(first.filePath).toMatch(/Use-Markdown\.md$/);
  expect(next.filePath).toMatch(/Use-Markdown-2\.md$/);
});
it('retains provenance, original ID and stale status on unrelated edits and rejects invalid transitions', async () => {
  const file = put('other.md', '\uFEFF' + source.replace(/\n/g, '\r\n'));
  expect(await parser.getDecision('decision-1')).toMatchObject({
    status: 'Previous',
    sourceQuestion: 'TASK-1#q1',
    promotionId: 'p-1',
    sourceProject: 'web',
    sourceDecisionId: 'decision-5',
    promotionPending: true,
    supersededBy: 'decision-2',
  });
  await writer.updateDecision('1', { title: 'New title' }, parser);
  const after = read(file);
  expect(after.startsWith('\uFEFF')).toBe(true);
  expect(after).toContain(provenance.replace(/\n/g, '\r\n'));
  expect(after).toContain('status: Previous');
  expect(after).toContain('updated_date:');
  expect(after).not.toMatch(/(?<!\r)\n/);
  for (const status of ['Previous', '', 'Unlisted']) {
    await expect(writer.updateDecision('1', { status }, parser)).rejects.toThrow(/status/i);
    await expect(writer.createDecision(dir, 'Invalid', { status }, parser)).rejects.toThrow(
      /status/i
    );
  }
  expect(read(file)).toBe(after);
});
it('wraps unmarked sections on the first write and timestamps only actual changes', async () => {
  const file = put(
    'one.md',
    "---\nid: decision-1\ntitle: One\ndate: '2026-01-01 09:30'\n---\n## Context\n\nBody\n\n## Decision\n\nKeep\n"
  );
  await writer.updateDecision('1', {}, parser);
  const stored = read(file);
  expect(stored).toContain('SECTION:CONTEXT:BEGIN');
  expect(stored).toContain('2026-01-01T09:30:00Z');
  expect(stored).toContain('updated_date:');
  await writer.updateDecision('1', {}, parser);
  expect(read(file)).toBe(stored);
  await writer.updateDecision('1', { context: '## Inside' }, parser);
  expect(await parser.getDecision('1')).toMatchObject({ context: '## Inside', decision: 'Keep' });
});
it('blocks ambiguous or archived edits and an active CLI lock', async () => {
  const file = put('a.md', cli);
  mkdirSync(join(dir, '.locks', 'decision-decision-1'), { recursive: true });
  await expect(writer.updateDecision('1', { title: 'Changed' }, parser)).rejects.toThrow(/lock/i);
  put('../archive/decisions/b.md', cli.replace('decision-1', 'decision-001'));
  await expect(writer.updateDecision('1', { title: 'Changed' }, parser)).rejects.toThrow(
    /ambiguous/i
  );
  put('../archive/decisions/c.md', cli.replace('decision-1', 'decision-2'));
  await expect(writer.updateDecision('2', { title: 'Changed' }, parser)).rejects.toThrow(
    /archive|identify/i
  );
  expect(read(file)).toBe(cli);
});
it('resolves only unique local successors and verified promoted answers', async () => {
  const task = read(join(__dirname, 'fixtures', 'task-questions-2.0.5.md.txt')).replace(
    '### Q2',
    'Decision: decision-1 <!-- promotion: p-1 -->\n\n### Q2'
  );
  const qa = put('../tasks/task-1.md', task);
  const file = put(
    'one.md',
    cli.replace(
      'status: Needs RFC',
      'status: Needs RFC\nsource_question: TASK-1#q1\nanswer_promotion: p-1\nsuperseded_by: decision-2'
    )
  );
  put('two.md', cli.replace('decision-1', 'decision-2'));
  const links = () => parser.getDecisionLinks('1');
  expect(await links()).toMatchObject({ sourceTask: 'TASK-1', successor: 'decision-2' });
  const original = read(file);
  writeFileSync(
    file,
    original.replace('#q1', '#Q1').replace('superseded_by: decision-2', 'superseded_by: 2')
  );
  expect(await links()).toEqual({ successor: 'decision-2' });
  writeFileSync(file, original);
  const local = parser.getTask.bind(parser);
  parser.getTask = async () => undefined;
  expect((await links()).sourceTask).toBeUndefined();
  parser.getTask = local;
  writeFileSync(qa, task.replace('p-1', 'p-2'));
  expect((await links()).sourceTask).toBeUndefined();
  writeFileSync(qa, task);
  writeFileSync(file, read(file).replace('TASK-1#q1', 'web::TASK-1#q1'));
  put('duplicate.md', cli.replace('decision-1', 'decision-002'));
  expect(await links()).toEqual({});
});
it('does not offer a cyclic successor or incomplete promotion', async () => {
  put('one.md', source);
  put(
    'two.md',
    cli
      .replace('decision-1', 'decision-2')
      .replace('status: Needs RFC', 'status: Needs RFC\nsuperseded_by: decision-001')
  );
  expect(await parser.getDecisionLinks('1')).toEqual({});
});
it('preserves mixed endings outside the edited decision section', async () => {
  const mixed = cli.replace('Default to Markdown.', 'Default to Markdown.\r\nSecond line.');
  const file = put('mixed.md', mixed);
  await writer.updateDecision('1', { context: 'First\nSecond' }, parser);
  expect(read(file)).toContain('First\nSecond\n<!-- SECTION:CONTEXT:END');
  expect(read(file)).toContain('Default to Markdown.\r\nSecond line.\n');
});
it('normalizes configured lists and refuses malformed scalar values', async () => {
  const configure = (value: string) => {
    writeFileSync(join(dir, 'config.yml'), config.replace(/\[Needs RFC.+\]/, value));
    parser.invalidateConfigCache();
  };
  configure("[' Proposed ', '', 0, false, Accepted]");
  expect(await parser.getDecisionStatuses()).toEqual(['Proposed', '0', 'false', 'Accepted']);
  configure('false');
  await expect(writer.createDecision(dir, 'Test', {}, parser)).rejects.toThrow(/decision_statuses/);
});
it('keeps the legacy status and writer rules', async () => {
  writeFileSync(join(dir, 'config.yml'), 'project_name: Old\n');
  const rec = await writer.createDecision(dir, 'Legacy', { status: 'ACCEPTED' }, parser);
  expect(rec.id).toBe('DECISION-001');
  expect((await parser.getDecision(rec.id))?.status).toBe('accepted');
  await writer.updateDecision(rec.id, { title: 'New' }, parser);
  expect((await parser.getDecision(rec.id))?.title).toBe('New');
});
