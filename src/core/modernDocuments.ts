import * as fs from 'node:fs';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { toString as headingText } from 'mdast-util-to-string';
import { CST, isNode, isMap, isScalar, parseDocument as yaml, stringify } from 'yaml';
import { load } from 'js-yaml';
import { FRONTMATTER_SCHEMA } from './frontmatterSchema';
import { findRecord, recordKey, recordFiles, readRecord } from './contentRecords';
import type { BacklogDocument } from './types';

export interface DocumentChanges {
  title?: string;
  content?: string;
  type?: string;
  tags?: string[];
  labels?: string[];
}

/** Like 2.0.5 markdownHeader, two thematic breaks around a paragraph are prose.
 * An invalid mapping, on the other hand, must never be edited as ordinary text. */
export function documentSource(source: string) {
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = source.slice(bom.length);
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  if (/^---(?!-)[^\n]*/.test(text) && !/^---[ \t]*(?:ya?ml)?[ \t]*(?:\r?\n|$)/i.test(text))
    throw new Error('Expected YAML frontmatter.');
  const match =
    /^(---[ \t]*(ya?ml)?[ \t]*\r?\n)([\s\S]*?)(^---(?:[ \t]+#[^\r\n]*)?[ \t]*(?:\r?\n|$))/im.exec(
      text
    );
  if (match?.index === 0) {
    const [, open, language, fields, close] = match;
    const parsed = yaml(fields);
    if (language || isMap(parsed.contents) || parsed.contents === null) {
      if (parsed.errors.length || (parsed.contents !== null && !isMap(parsed.contents)))
        throw new Error('Invalid YAML header.');
      const data = (load(fields, { schema: FRONTMATTER_SCHEMA }) ?? {}) as Record<string, unknown>;
      return { bom, newline, open, fields, close, data, body: text.slice(match[0].length) };
    }
  }
  return {
    bom,
    newline,
    open: '',
    fields: '',
    close: '',
    data: {} as Record<string, unknown>,
    body: text,
  };
}

interface StoredDocument extends BacklogDocument {
  hidden?: boolean;
  archived?: boolean;
}
export function readDocuments(root: string, includeArchive = false, strict = false) {
  const docs: StoredDocument[] = [];
  for (const archived of includeArchive ? [false, true] : [false]) {
    const dir = archived ? path.join(root, 'archive') : root;
    if (archived && fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      if (strict) throw new Error('Cannot check a linked archive.');
      continue;
    }
    for (const file of recordFiles(path.join(dir, 'docs'), strict)) {
      try {
        const doc = parseModernDocument(readRecord(file), file, dir, true);
        if (doc && (!archived || doc.kind === 'managed')) {
          if (archived) doc.archived = true;
          docs.push(doc);
        }
      } catch (error) {
        if (strict) throw new Error('Cannot check ' + file, { cause: error });
      }
    }
  }
  return docs;
}

export function parseModernDocument(
  source: string,
  filePath: string,
  root: string,
  includeHidden = false
): StoredDocument | undefined {
  const { data, body } = documentSource(source);
  const hidden = data['exclude-from-backlog'] === true;
  if (hidden && !includeHidden) return;
  const relative = path.relative(path.join(root, 'docs'), filePath).split(path.sep).join('/');
  const managed = Object.hasOwn(data, 'id');
  const id = String(data.id || '');
  const heading =
    !data.title && fromMarkdown(body).children.find((n) => n.type === 'heading' && n.depth === 1);
  const name = path.basename(filePath);
  const title = String(
    data.title || (heading && headingText(heading)) || name.replace(/\.md$/i, '') || name
  );
  const doc: StoredDocument = {
    ...(hidden && { hidden }),
    kind: managed ? 'managed' : 'file',
    id,
    path: relative,
    filePath,
    title,
    tags: [],
    content: body,
  };
  if (managed) {
    doc.labels = Array.isArray(data.labels) ? data.labels.map(String) : [];
    if (data.created_date) doc.createdAt = String(data.created_date);
    if (data.updated_date) doc.updatedAt = String(data.updated_date);
  }
  return doc;
}

export const documentLockKey = (doc: BacklogDocument) =>
  doc.kind === 'file' ? 'file:' + doc.path : recordKey('doc', doc.id);

export function selectDocument(docs: StoredDocument[], selector: string) {
  const doc = storedDocument(docs, selector);
  return doc?.archived || doc?.hidden ? undefined : doc;
}

function storedDocument(docs: StoredDocument[], selector: string) {
  const qualified = selector.startsWith('./');
  if (!qualified) {
    const found = findRecord('doc', docs, selector);
    if (found) return found;
  }
  const relative = qualified ? selector.slice(2) : selector;
  if (
    !/\.md$/i.test(relative) ||
    relative.includes('\0') ||
    relative.split('/').some((p) => !p || p === '.' || p === '..')
  )
    return;
  const file = docs.find((doc) => !doc.archived && doc.path === relative);
  return file?.kind === 'managed' ? findRecord('doc', docs, file.id) : file;
}

function checkChanges(changes: DocumentChanges) {
  if (changes.type !== undefined || changes.tags !== undefined)
    throw new Error('Use labels for 2.x documents.');
  if (changes.title !== undefined && !changes.title.trim())
    throw new Error('A document title is required.');
}

export function newDocument(id: string, title: string, changes: DocumentChanges, now: string) {
  checkChanges({ ...changes, title });
  const fields = stringify(
    { id, title, created_date: now, labels: changes.labels?.length ? changes.labels : undefined },
    { lineWidth: 0, compat: 'yaml-1.1' }
  );
  return '---\n' + fields + '---\n\n' + (changes.content ?? '') + '\n';
}

/** Patch individual YAML values at their original offsets. Check the full
 * resulting mapping to catch e.g. an alias that also changed another field. */
export function patchMetadata(fields: string, changes: Record<string, unknown>, newline: string) {
  const mapping = yaml(fields, { keepSourceTokens: true }).contents;
  const replacements: { from: number; to: number; text: string }[] = [];
  for (const [key, value] of Object.entries(changes)) {
    const item =
      isMap(mapping) && mapping.items.find((i) => isScalar(i.key) && i.key.value === key);
    if (!item) {
      if (value === undefined) continue;
      const field = stringify(
        { [key]: value },
        { lineWidth: 0, compat: 'yaml-1.1', collectionStyle: 'flow' }
      )
        .trim()
        .slice(1, -1)
        .trim();
      if (isMap(mapping) && mapping.flow && mapping.range) {
        replacements.push({
          from: mapping.range[0] + 1,
          to: mapping.range[0] + 1,
          text: field + (mapping.items.length ? ', ' : ''),
        });
      } else replacements.push({ from: fields.length, to: fields.length, text: field + newline });
      continue;
    }
    if (!isNode(item.value) || !item.value.range || !isNode(item.key) || !item.key.range)
      throw new Error('Cannot safely replace ' + key + '.');
    const range = item.value.range;
    const token = item.value.srcToken;
    if (value === undefined) {
      if (isMap(mapping) && mapping.flow)
        throw new Error('Cannot safely remove ' + key + ' from inline metadata.');
      replacements.push({ from: item.key.range[0], to: range[1], text: '' });
      continue;
    }
    let text = JSON.stringify(value);
    if (token?.type === 'block-scalar') text += token.props.slice(1).map(CST.stringify).join('');
    else if (range[0] === range[1]) {
      if (!/\s/.test(fields[range[0] - 1])) text = ' ' + text;
      if (fields[range[0]] === '#') text += ' ';
    } else if (fields[range[1] - 1] === '\n') text += newline;
    replacements.push({ from: range[0], to: range[1], text });
  }
  for (const { from, to, text } of replacements.sort((a, b) => b.from - a.from)) {
    fields = fields.slice(0, from) + text + fields.slice(to);
  }
  return fields;
}

export function editDocument(
  source: string,
  doc: BacklogDocument,
  changes: DocumentChanges,
  now: string
) {
  checkChanges(changes);
  const original = documentSource(source);
  const { open, newline, body } = original;
  const patch: Record<string, unknown> = {};
  if (changes.title !== undefined && changes.title !== doc.title) patch.title = changes.title;
  if (changes.labels !== undefined) {
    if (doc.kind === 'file') throw new Error('Only managed documents have labels.');
    if (!isDeepStrictEqual(doc.labels, changes.labels))
      patch.labels = changes.labels.length ? changes.labels : undefined;
  }
  const content =
    changes.content === undefined || changes.content === body
      ? body
      : changes.content.replace(/\r?\n/g, newline);
  if (!Object.keys(patch).length && content === body) return source;
  if (!open) patch.title = changes.title ?? doc.title;
  if (doc.kind === 'managed') patch.updated_date = now;
  return patchRecord(original, patch, content);
}

export function patchRecord(
  original: ReturnType<typeof documentSource>,
  patch: Record<string, unknown>,
  content: string
) {
  const { bom, open, fields, close, newline, data } = original;
  const metadata = patchMetadata(fields, patch, newline);
  const header =
    open || metadata ? (open || '---' + newline) + metadata + (close || '---' + newline) : '';
  const result =
    bom + header + (header && !header.endsWith('\n') && content ? newline : '') + content;
  const expected = { ...data, ...patch };
  for (const [key, value] of Object.entries(patch)) if (value === undefined) delete expected[key];
  const read = documentSource(result);
  if (!isDeepStrictEqual(read.data, expected) || read.body !== content)
    throw new Error('Record edit would change other metadata or body text.');
  return result;
}
