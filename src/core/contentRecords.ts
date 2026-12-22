import * as fs from 'node:fs';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { BacklogConfig } from './types';
import type { BacklogParser } from './BacklogParser';
import { gitSources, nextTaskId, readBlobs, refreshTaskRefs } from './taskAllocation';
import { publishTask, TaskLocks } from './taskLocks';

type Prefix = 'doc' | 'decision';

/** Content IDs can have nonnumeric bodies. Only numeric bodies lose padding. */
export function recordKey(prefix: Prefix, id: string) {
  const body = id
    .trim()
    .replace(new RegExp('^' + prefix + '-', 'i'), '')
    .trim();
  return body ? prefix + '-' + body.toLowerCase().replace(/^0+(?=\d+$)/, '') : undefined;
}

export function findRecord<T extends { id: string }>(prefix: Prefix, records: T[], id: string) {
  const key = recordKey(prefix, id);
  if (!key) return;
  const matches = records.filter((r) => recordKey(prefix, r.id) === key);
  if (matches.length > 1)
    throw new Error('Ambiguous ' + prefix + ' ID ' + id + '. Check the matching files.');
  return matches[0];
}

export function readRecord(file: string) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file));
}

/** Stay inside the owning project, even with linked directories or circular links.
 * An incomplete inventory is safe to browse but cannot allocate a new ID. */
export function* recordFiles(
  directory: string,
  strict = false,
  recursive = true
): Generator<string> {
  let entries: fs.Dirent[];
  try {
    const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isDirectory()) {
      if (strict) throw new Error('Cannot check content under ' + directory);
      return;
    }
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (strict) throw error;
    return;
  }
  for (const entry of entries) {
    const file = path.join(directory, entry.name);
    if (strict && entry.isSymbolicLink()) throw new Error('Cannot check linked content at ' + file);
    if (entry.isDirectory() && recursive) yield* recordFiles(file, strict);
    else if (entry.isFile() && /\.md$/i.test(entry.name)) yield file;
  }
}

export async function createRecord(
  parser: BacklogParser,
  prefix: Prefix,
  title: string,
  readId: (source: string) => unknown,
  serialize: (id: string, config: BacklogConfig) => string
) {
  if (!title.trim()) throw new Error('A title is required.');
  const folder = prefix === 'doc' ? 'docs' : 'decisions';
  const dir = parser.getBacklogPath();
  const config = await parser.getConfig();
  parser.format.taskEditFormat(undefined, '2.x');
  fs.mkdirSync(dir, { recursive: true });
  const locks = await TaskLocks.forProject(dir, config);
  if (locks.usesGit) await refreshTaskRefs(dir, config, parser.trusted);
  return locks.run({ allocate: true }, async (verify) => {
    const ids = new Set<string>();
    function reserve(source: string, where: string) {
      try {
        const key = recordKey(prefix, String(readId(source) ?? ''));
        if (key) ids.add(key);
      } catch (error) {
        throw new Error('Cannot check for an existing ID in ' + where, { cause: error });
      }
    }
    const roots = [dir];
    if (locks.usesGit) {
      const { linked, blobs } = await gitSources(dir, config, folder);
      roots.push(...linked);
      const contents = await readBlobs(dir, [...blobs.keys()]);
      const files = [...blobs.values()];
      contents.forEach((source, i) => reserve(source, [...files[i]].join(', ')));
    }
    for (const root of roots) {
      const archive = path.join(root, 'archive');
      if (fs.lstatSync(archive, { throwIfNoEntry: false })?.isSymbolicLink())
        throw new Error('Cannot check a linked archive.');
      for (const parent of [root, archive]) {
        for (const file of recordFiles(path.join(parent, folder), true, prefix === 'doc'))
          reserve(readRecord(file), file);
      }
    }
    const id = nextTaskId(ids, { ...config, task_prefix: prefix }).toLowerCase();
    // Both 2.x record kinds keep the ID in YAML and use a title with a
    // collision suffix on disk. Only choose the name while holding create.
    const name =
      title
        .replace(/[<>:"/\\|?*\p{Cc}]/gu, '-')
        .replace(/['(),!@#$%^&+=[\]{};]/g, '')
        .replace(/[\s-]+/g, '-')
        .replace(/^-|-$/g, '') || 'untitled';
    const target = path.join(dir, folder);
    let filePath = path.join(target, name + '.md');
    for (let suffix = 2; fs.lstatSync(filePath, { throwIfNoEntry: false }); suffix++)
      filePath = path.join(target, name + '-' + suffix + '.md');
    const content = serialize(id, config);
    if (!isDeepStrictEqual(config, await parser.getConfig()))
      throw new Error('Project settings changed. Retry creation.');
    parser.format.taskEditFormat(undefined, '2.x');
    verify();
    fs.mkdirSync(target, { recursive: true });
    publishTask(filePath, content, verify);
    return { id, filePath };
  });
}

/** Resolve again after acquiring the CLI lock. Never apply an edit to a
 * different file that now claims the same selector or ID. */
export async function editRecord<T extends { filePath: string }>(
  parser: BacklogParser,
  kind: 'document' | 'decision',
  lookup: () => Promise<T | undefined>,
  keyOf: (item: T) => string | undefined,
  edit: (source: string, item: T, config: BacklogConfig) => string
) {
  const config = await parser.getConfig();
  const initial = await lookup();
  const key = initial && keyOf(initial);
  if (!initial || !key) throw new Error('Cannot identify the requested ' + kind + '.');
  const original = readRecord(initial.filePath);
  parser.format.taskEditFormat(undefined, '2.x');
  const locks = await TaskLocks.forProject(parser.getBacklogPath(), config);
  return locks.run({ content: { kind, key } }, async (verify) => {
    const current = await lookup();
    if (
      !current ||
      current.filePath !== initial.filePath ||
      keyOf(current) !== key ||
      !isDeepStrictEqual(config, await parser.getConfig())
    )
      throw new Error('The selected record changed. Refresh and retry.');
    const result = edit(original, current, config);
    parser.format.taskEditFormat(undefined, '2.x');
    if (result !== original) publishTask(current.filePath, result, verify, original);
  });
}
