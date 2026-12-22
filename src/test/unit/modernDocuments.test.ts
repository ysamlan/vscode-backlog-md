import { beforeEach, afterEach, expect, it } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';

let root: string, dir: string, parser: BacklogParser;
const writer = new BacklogWriter();
function put(name: string, source: string) {
  const file = join(dir, 'docs', name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
  return file;
}
const read = (file: string) => readFileSync(file, 'utf8');
const config = 'backlog_data_version: v2.0.2\nfilesystem_only: true\n';
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'docs-'));
  dir = join(root, 'backlog');
  mkdirSync(dir);
  writeFileSync(join(dir, 'config.yml'), config);
  parser = new BacklogParser(dir);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('browses unmanaged files by exact relative path without adopting them', async () => {
  const a = '\uFEFF# Server *notes* and [links](url)\r\n\r\nMore\r\n';
  const b = '--- yaml\r\n# project\r\ntitle: Mobile\r\n--- # end\r\n# Client\r\n';
  const paths = [put('server/README.md', a), put('mobile/README.md', b)];
  put('doc-10 - Notes.md', 'No top level heading.');
  put('.local/usage.MD', '> # Quoted\n\nGuide\n=====\n');
  expect(await parser.getDocuments()).toHaveLength(4);
  expect(await parser.getDocument('./server/README.md')).toMatchObject({
    kind: 'file',
    id: '',
    path: 'server/README.md',
    title: 'Server notes and links',
    content: a.slice(1),
  });
  expect(await parser.getDocument('mobile/README.md')).toMatchObject({
    kind: 'file',
    title: 'Mobile',
    content: '# Client\r\n',
  });
  expect((await parser.getDocument('.local/usage.MD'))?.title).toBe('Guide');
  expect((await parser.getDocument('doc-10 - Notes.md'))?.title).toBe('doc-10 - Notes');
  for (const key of ['README.md', './Server/README.md', '../docs/mobile/README.md', 'doc-10', ''])
    expect(await parser.getDocument(key)).toBeUndefined();
  expect(paths.map(read)).toEqual([a, b]);
});
it('keeps thematic breaks as prose and isolates malformed metadata', async () => {
  const prose = '---\nAn introduction\n---\n# A document\n';
  put('break.md', prose);
  put('bad.md', '---\ntitle: [broken\n---\n# Broken\n');
  put('comment.md', '---\n# a comment\n---\n# Heading\n');
  put('hidden.md', '---\nexclude-from-backlog: true\n---\n# Secret\n');
  put('visible.md', '---\nexclude-from-backlog: "true"\n---\n# Visible\n');
  expect((await parser.getDocument('break.md'))?.content).toBe(prose);
  expect((await parser.getDocuments()).map((doc) => doc.title)).toEqual([
    'A document',
    'Heading',
    'Visible',
  ]);
  await expect(writer.createDocument(dir, 'New', {}, parser)).rejects.toThrow(
    /bad\.md|unreadable/i
  );
});
it('uses 2.x labels, preserving mixed and promotion metadata on edit', async () => {
  const source =
    '\uFEFF---\r\nid: doc-004\r\n# keep me\r\ntitle: Old\r\ntype: guide\r\ntags: [earlier]\r\nlabels: [api,guide]\r\nsource_project: web\r\nsource_document: doc-2\r\npromotion_pending: { path: notes.md }\r\ncustom: "007"\r\n---\r\n\r\nBody\r\n';
  const file = put('guides/old.md', source);
  const record = await parser.getDocument('DOC-4');
  expect(record).toMatchObject({
    id: 'doc-004',
    title: 'Old',
    labels: ['api', 'guide'],
    path: 'guides/old.md',
  });
  expect(record?.type).toBeUndefined();
  expect(record?.tags).toEqual([]);
  await writer.updateDocument('doc-4', { title: 'Old' }, parser);
  expect(read(file)).toBe(source);
  await writer.updateDocument('doc-4', { title: 'New', labels: ['release'] }, parser);
  const result = read(file);
  expect(result.startsWith('\uFEFF---\r\n')).toBe(true);
  expect(result).not.toMatch(/(?<!\r)\n/);
  for (const line of [
    '# keep me',
    'tags: [earlier]',
    'type: guide',
    'source_project: web',
    'source_document: doc-2',
    'promotion_pending: { path: notes.md }',
    'custom: "007"',
  ])
    expect(result).toContain(line);
  expect(await parser.getDocument('./guides/old.md')).toMatchObject({
    title: 'New',
    labels: ['release'],
    updatedAt: expect.any(String),
  });
  expect(result.endsWith('---\r\n\r\nBody\r\n')).toBe(true);
});
it('edits ordinary titles and bodies without adding a management record', async () => {
  const file = put('a/file.md', '\uFEFF# Original\r\n');
  await writer.updateDocument('./a/file.md', { title: 'Title' }, parser);
  expect(read(file)).toContain('# Original\r\n');
  expect(read(file)).not.toMatch(/id:|updated_date/);
  await writer.updateDocument('./a/file.md', { content: '# Modified\n' }, parser);
  expect(read(file)).toContain('# Modified\r\n');
  await expect(writer.updateDocument('./a/file.md', { labels: ['x'] }, parser)).rejects.toThrow(
    /label|managed/i
  );
  const plain = put('bare.md', '# Text\n');
  await writer.updateDocument('bare.md', { content: '---\nid: doc-55\n---\n# Changed' }, parser);
  expect(read(plain)).toContain('title: Text');
  expect(await parser.getDocument('bare.md')).toMatchObject({
    kind: 'file',
    title: 'Text',
    content: '---\nid: doc-55\n---\n# Changed',
  });
  expect(await parser.getDocument('doc-55')).toBeUndefined();
});
it.each(['../archive/docs/b.md', 'hidden.md'])(
  'reserves hidden aliases in %s before resolving a selector',
  async (name) => {
    const file = put('a.md', '---\nid: doc-1\n---\n# A');
    put(name, '---\nid: doc-001\nexclude-from-backlog: true\n---\n# B');
    put('clash.md', '---\nid: notes.md\nexclude-from-backlog: true\n---\n');
    put('notes.md', '# File');
    expect(await parser.getDocuments()).toHaveLength(2);
    expect(await parser.getDocument('notes.md')).toBeUndefined();
    expect((await parser.getDocument('./notes.md'))?.title).toBe('File');
    for (const selector of ['doc-1', './a.md'])
      await expect(writer.updateDocument(selector, { title: 'Changed' }, parser)).rejects.toThrow(
        /ambiguous/i
      );
    expect(read(file)).not.toContain('Changed');
  }
);
it('understands merged YAML identities and refuses to alter aliased fields silently', async () => {
  put('hidden.md', '---\ndefaults: &doc {id: doc-7, exclude-from-backlog: true}\n<<: *doc\n---\n');
  const file = put('a.md', '---\nid: doc-1\ntitle: &name Name\ncustom: *name\n---\n');
  expect(await parser.getDocuments()).toHaveLength(1);
  expect((await writer.createDocument(dir, 'Test', {}, parser)).id).toBe('doc-8');
  await expect(writer.updateDocument('doc-1', { title: 'Changed' }, parser)).rejects.toThrow();
  expect(read(file)).toContain('title: &name Name');
});
it.each(['title: >- # retain\n  Old\n', 'title: # retain\n'])(
  'keeps comments on changed YAML titles %s',
  async (title) => {
    const file = put('example.md', '---\n' + title + '---\n# Start');
    await writer.updateDocument('./example.md', { title: 'Changed' }, parser);
    expect(read(file)).toContain('# retain');
    expect((await parser.getDocument('example.md'))?.title).toBe('Changed');
  }
);
it('reserves excluded, nested and archived IDs, even on an unrelated filename', async () => {
  put('sub/n.md', '---\nid: doc-3\n---\n# Title');
  put('../archive/docs/sub/d.md', '---\nid: doc-6\n---\n');
  put('omit.md', '---\nid: doc-007\nexclude-from-backlog: true\n---\n');
  expect(await parser.getDocument('doc-7')).toBeUndefined();
  const saved = await writer.createDocument(
    dir,
    'New document',
    { labels: ['docs'], content: 'Body' },
    parser
  );
  expect(saved.id).toBe('doc-8');
  expect(read(saved.filePath)).not.toMatch(/updated_date|tags:|type:/);
  expect(await parser.getDocument('DOC-008')).toMatchObject({
    title: 'New document',
    labels: ['docs'],
  });
});
it('keeps path selectors distinct from managed IDs and refuses ambiguous mutations', async () => {
  const a = put('a.md', '---\nid: doc-1\ntitle: A\n---\n');
  put('b.md', '---\nid: doc-001\ntitle: B\n---\n');
  put('x.md', '---\nid: notes.md\ntitle: Managed\n---\n');
  put('notes.md', '# Notes\n');
  expect((await parser.getDocument('notes.md'))?.title).toBe('Managed');
  expect((await parser.getDocument('./notes.md'))?.title).toBe('Notes');
  await expect(writer.updateDocument('doc-1', { title: 'Changed' }, parser)).rejects.toThrow(
    /ambiguous/i
  );
  await expect(writer.updateDocument('a.md', { title: 'Changed' }, parser)).rejects.toThrow(
    /ambiguous/i
  );
  expect(read(a)).toContain('title: A');
});
it('rejects redirects, respects the CLI record lock and does not delete a document', async () => {
  const a = put('a.md', '---\nid: doc-1\ntitle: A\n---\n');
  mkdirSync(join(dir, '.locks', 'document-doc-1'), { recursive: true });
  await expect(writer.updateDocument('doc-001', { title: 'Changed' }, parser)).rejects.toThrow(
    /lock/i
  );
  await expect(writer.deleteDocument('doc-1', parser)).rejects.toThrow();
  expect(existsSync(a)).toBe(true);
  symlinkSync(root, join(dir, 'docs', 'redirect'), 'junction');
  expect(await parser.getDocument('./redirect/backlog/docs/a.md')).toBeUndefined();
});
it('reserves committed documents from other branches in a git project', async () => {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  writeFileSync(
    join(dir, 'config.yml'),
    'backlog_data_version: 2\ncheck_active_branches: true\nremote_operations: false\n'
  );
  git('init', '-q', '-b', 'main');
  git('add', 'backlog');
  const commit = () =>
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'docs');
  commit();
  git('switch', '-qc', 'other');
  put('a/b.md', '---\nid: doc-41\n---\n# Test');
  git('add', 'backlog');
  commit();
  git('switch', '-q', 'main');
  expect((await writer.createDocument(dir, 'After', {}, parser)).id).toBe('doc-42');
});
it('continues to round-trip type and tags for legacy records', async () => {
  writeFileSync(join(dir, 'config.yml'), 'project_name: Old\n');
  const doc = await writer.createDocument(dir, 'Old', { type: 'guide', tags: ['x'] }, parser);
  await writer.updateDocument(doc.id, { tags: ['y'] }, parser);
  expect(await parser.getDocument(doc.id)).toMatchObject({ tags: ['y'], type: 'guide' });
});
