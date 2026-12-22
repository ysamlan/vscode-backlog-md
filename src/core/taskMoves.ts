import * as fs from 'node:fs';
import * as path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { BacklogParser } from './BacklogParser';
import type { FrontmatterData } from './BacklogWriter';
import { nextTaskId, refreshTaskRefs, reserveTasks } from './taskAllocation';
import {
  checkPath,
  protectsCompletion,
  verifyBytes,
  verifyRecord,
  type DeletionOptions,
} from './taskLifecycle';
import { publishTask, TaskLocks } from './taskLocks';
import {
  canonicalTaskId,
  isArchivedTask,
  isReadOnlyTask,
  taskIdsEqual,
  taskIdPrefix,
  type BacklogConfig,
  type Task,
} from './types';
import { ReviewRequired } from './taskConfirmation';
import { readFieldTimes } from './taskHistory';
import { formatUtcTimestamp } from './utcTimestamp';

type RecordFile = Pick<Task, 'id' | 'filePath' | 'folder'>;
type Source = { rawContent: string; frontmatter: FrontmatterData; body: string };
type RecordEntry = Source & RecordFile;
type Codec = {
  read(file: RecordFile): Source;
  write(source: Source): string;
  header(raw: string): FrontmatterData;
};
type Conversion = (task: Task, visible: Task, newId: string, config: BacklogConfig) => Source;
const draft = (id: string) => /^draft-/i.test(id);
const fileId = (file: string) =>
  path.basename(file).match(/^([a-z][a-z0-9_]*-\d+(?:\.\d+)*)/i)?.[1];

function namesDependency(value: string, id: string) {
  return (!draft(id) || !!taskIdPrefix(value)) && taskIdsEqual(value, id);
}

/** A bare dependency names a task even when held by a draft. References
 * require an exact prefixed ID. Leave paths, qualified links and prose alone. */
export function retarget(data: FrontmatterData, oldId: string, newId?: string) {
  let changed = false;
  for (const field of ['dependencies', 'references'] as const) {
    const raw = data[field];
    if (raw == null) continue;
    const entries: unknown[] = Array.isArray(raw) ? raw : [raw];
    const result: unknown[] = [];
    let matched = false;
    for (const value of entries) {
      const link =
        (typeof value === 'string' || typeof value === 'number') &&
        (field === 'references'
          ? !!taskIdPrefix(String(value)) && taskIdsEqual(String(value), oldId)
          : namesDependency(String(value), oldId));
      matched ||= link;
      const replacement = link ? newId : value;
      if (replacement !== undefined && (replacement !== newId || !result.includes(newId)))
        result.push(replacement);
    }
    if (matched) {
      data[field] = result as string[];
      changed = true;
    }
  }
  return changed;
}

function enumerate(root: string) {
  const files: string[] = [];
  for (const folder of ['tasks', 'completed', 'archive/tasks', 'drafts', 'archive/drafts']) {
    const dir = path.join(root, folder);
    checkPath(root, path.join(dir, 'check.md'));
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      if (!name.endsWith('.md')) continue;
      const file = path.join(dir, name);
      if (!fs.lstatSync(file).isFile()) throw new Error('Check the task file ' + file);
      files.push(file);
    }
  }
  return files;
}
export function nextDraft(
  root: string,
  config: BacklogConfig,
  read: (file: string) => string | undefined
) {
  const ids = enumerate(root).flatMap((file) => [fileId(file) ?? '', read(file) ?? '']);
  return nextTaskId(ids, { ...config, task_prefix: 'DRAFT' });
}
export function newRecordPath(root: string, id: string, title: string) {
  const slug = title
    .replace(/[<>:"/\\|?*'(),!@#$%^&+=[\]{}]/g, '')
    .replace(/[\s-]+/g, '-')
    .slice(0, 80);
  const dir = path.join(root, draft(id) ? 'drafts' : 'tasks');
  const file = path.join(dir, id.toLowerCase() + ' - ' + slug + '.md');
  if (path.dirname(path.resolve(file)) !== path.resolve(dir))
    throw new Error('Check the task ID and title before creating a file.');
  checkPath(root, file);
  return file;
}

function checkDependencies(
  id: string,
  data: FrontmatterData,
  corpus: RecordEntry[],
  visible: Task[],
  ambiguous: Set<string>,
  prefix: string
) {
  const key = (value: string) => canonicalTaskId(String(value), prefix);
  const edges = new Map<string, string[]>();
  for (const item of corpus)
    edges.set(key(item.id), [item.frontmatter.dependencies ?? []].flat().map(key));
  const visit = () => {
    const todo = [data.dependencies ?? []].flat().map(key);
    const seen = new Set<string>();
    while (todo.length) {
      const node = todo.pop()!;
      if (node === key(id))
        throw new Error('These dependencies would create a cycle through ' + id);
      if (ambiguous.has(node))
        throw new Error('Ambiguous dependency ' + node + '. Run backlog doctor.');
      if (seen.has(node)) continue;
      seen.add(node);
      todo.push(...(edges.get(node) ?? []));
    }
  };
  visit();
  const paths = new Set(corpus.map((item) => item.filePath));
  for (const task of visible) {
    if (!paths.has(task.filePath)) edges.set(key(task.id), task.dependencies.map(key));
  }
  visit();
}

function stampLinkEdit(record: RecordEntry) {
  const data = record.frontmatter;
  data.updated_date = formatUtcTimestamp();
  if (draft(record.id)) return;
  const times = data.field_updated_at;
  if (times !== undefined && (!times || typeof times !== 'object' || Array.isArray(times)))
    throw new Error('Cannot update malformed field_updated_at in ' + record.id);
  const last = Date.parse(readFieldTimes(times).content ?? '') || 0;
  data.field_updated_at = {
    ...times,
    content: new Date(Math.max(Date.now(), last + 1)).toISOString(),
  };
}

/** Hold the allocation lock while discovering links, then take exactly the
 * record locks we need. No publication until the whole plan is validated. */
export async function vacateId(
  parser: BacklogParser,
  selected: Task,
  operation: 'promote' | 'demote' | 'discard' | 'delete',
  codec: Codec,
  options: DeletionOptions & { refreshAssignee?: boolean } = {},
  convert?: Conversion
): Promise<string> {
  const root = parser.getBacklogPath();
  const config = await parser.getConfig();
  const locks = await TaskLocks.forProject(root, config);
  const promote = operation === 'promote';
  if (
    isArchivedTask(selected) !== (operation === 'delete') ||
    (operation !== 'delete' &&
      (selected.folder === 'drafts') !== (promote || operation === 'discard'))
  )
    throw new Error('Select a matching task or draft. Archive before deleting.');
  if (options.expected) verifyRecord(selected, options.expected);
  if (
    operation === 'delete' &&
    protectsCompletion(parser, selected, config) &&
    (!options.expected || !options.confirmedCompleted)
  )
    throw new Error('Deleting completed history requires additional confirmation.');
  if ((promote || options.refreshAssignee) && locks.usesGit)
    await refreshTaskRefs(root, config, parser.trusted);

  const changed: string[] = [];
  let pending: string[] = [];
  let result = '';
  try {
    return await locks.run({ allocate: true }, async (verifyAllocation) => {
      const files = enumerate(root);
      const records = files.map((filePath): RecordEntry => {
        const name = fileId(filePath) ?? '';
        const file = {
          id: name,
          filePath,
          folder: draft(name) ? ('drafts' as const) : ('tasks' as const),
        };
        const source = codec.read(file);
        return { ...file, ...source, id: source.frontmatter.id || name };
      });
      const source = records.find((r) => r.filePath === selected.filePath);
      if (!source) throw new Error('Source changed. Refresh before retrying.');
      const prefix = config.task_prefix || 'TASK';
      const key = (id: string) => canonicalTaskId(id, prefix);
      const claims = new Map<string, Set<string>>();
      for (const record of records) {
        for (const id of [record.id, fileId(record.filePath)]) {
          if (!id) continue;
          const paths = claims.get(key(id)) ?? new Set<string>();
          paths.add(record.filePath);
          claims.set(key(id), paths);
        }
      }
      const parent = source.frontmatter.parent_task_id || source.frontmatter.parent;
      let id: string | undefined;
      if (promote) {
        const { ids } = await reserveTasks(root, config, locks.usesGit, codec.header);
        const task = parent ? await parser.getTask(String(parent)) : undefined;
        if (parent && (!task || task.folder !== 'tasks'))
          throw new Error('Select an unambiguous active parent before promoting.');
        id = nextTaskId(ids, config, task?.id);
      } else if (operation === 'demote')
        id = nextTaskId(claims.keys(), { ...config, task_prefix: 'DRAFT' });
      if (id && claims.has(key(id))) throw new Error('Another file claims ' + id);
      const affected = records.filter((record) => {
        if (record === source) return false;
        const parentId = record.frontmatter.parent_task_id || record.frontmatter.parent;
        if (parentId && namesDependency(String(parentId), selected.id))
          throw new Error('Reparent ' + record.id + ' before moving or deleting ' + selected.id);
        return retarget(record.frontmatter, selected.id, id);
      });
      const targets = [source, ...affected];
      pending = targets.map((t) => t.id);
      for (const record of targets) {
        const name = fileId(record.filePath);
        if (!name || !record.frontmatter.id || key(name) !== key(record.id))
          throw new Error('The ID does not match the filename ' + record.filePath);
        if (claims.get(key(record.id))?.size !== 1)
          throw new Error('Several files claim ' + record.id);
      }
      return locks.run(
        { tasks: targets, fields: !draft(selected.id) ? [selected.id] : [] },
        async (verifyRecords) => {
          parser.invalidateTaskCache();
          const [current, visible, board, conflicts, settings] = await Promise.all([
            parser.getTask(selected.id),
            parser.getVisibleTask(selected.id),
            parser.getTasksWithCrossBranch(),
            parser.getTaskConflicts(),
            parser.getConfig(),
          ]);
          if (
            !current ||
            !visible ||
            isReadOnlyTask(visible) ||
            !isDeepStrictEqual(settings, config)
          )
            throw new Error('Task or project changed or ambiguous. Refresh before retrying.');
          verifyRecord(current, selected);
          const ambiguous = new Set(conflicts.map((c) => c.id));
          for (const [claim, paths] of claims) if (paths.size > 1) ambiguous.add(claim);
          for (const target of targets) {
            if (ambiguous.has(key(target.id)))
              throw new Error('Ambiguous ID ' + target.id + '. Run backlog doctor.');
            if (board.some((t) => key(t.id) === key(target.id) && isReadOnlyTask(t)))
              throw new Error(
                'Cannot change links in read-only ' + target.id + '. Resolve the branch first.'
              );
          }
          const verify = () => {
            verifyAllocation();
            verifyRecords();
            parser.format.taskEditFormat(selected.filePath, '2.x');
          };
          verify();
          verifyBytes(selected);
          if (!isDeepStrictEqual(files, enumerate(root)) || records.some((r) => readChanged(r)))
            throw new Error('Records changed during link discovery. Refresh and retry.');
          const links = affected.map((record) => {
            stampLinkEdit(record);
            return { record, text: codec.write(record) };
          });
          if (id && !convert) throw new Error('Missing task conversion.');
          if (id && convert) {
            const moved = convert(current, visible, id, config);
            checkDependencies(id, moved.frontmatter, records, board, ambiguous, prefix);
            const destination = newRecordPath(root, id, moved.frontmatter.title || 'Untitled');
            const output = codec.write(moved);
            fs.mkdirSync(path.dirname(destination), { recursive: true });
            publishTask(destination, output, () => {
              verify();
              verifyBytes(selected);
            });
            parser.invalidateTaskCache(destination);
            result = 'Created ' + id + ' at ' + destination + '.';
            verify();
            verifyBytes(selected);
            fs.unlinkSync(selected.filePath);
            parser.invalidateTaskCache(selected.filePath);
            result = 'Moved ' + selected.id + ' to ' + id + '.';
            pending.shift();
          }
          for (const { record, text } of links) {
            publishTask(
              record.filePath,
              text,
              () => {
                verify();
                checkPath(root, record.filePath);
                if (!id) verifyBytes(selected);
              },
              record.rawContent
            );
            parser.invalidateTaskCache(record.filePath);
            changed.push(record.id);
            pending.splice(pending.indexOf(record.id), 1);
          }
          if (!id) {
            verify();
            verifyBytes(selected);
            fs.unlinkSync(selected.filePath);
            parser.invalidateTaskCache(selected.filePath);
            result = 'Deleted ' + selected.id + '.';
            pending.shift();
          }
          return id ?? selected.id;
        }
      );
    });
  } catch (error) {
    if (error instanceof ReviewRequired || (!result && !changed.length && !pending.length))
      throw error;
    throw new Error(
      (result || 'Kept ' + selected.id + '.') +
        ' Links changed in ' +
        (changed.join(', ') || 'none') +
        '. Skipped ' +
        (pending.join(', ') || 'none') +
        '. ' +
        (error instanceof Error ? error.message : String(error)),
      { cause: error }
    );
  }
}

function readChanged(record: RecordEntry) {
  return fs.readFileSync(record.filePath, 'utf8') !== record.rawContent;
}
