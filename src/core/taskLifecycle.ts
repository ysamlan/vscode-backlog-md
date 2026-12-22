import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { BacklogParser } from './BacklogParser';
import { TaskLocks } from './taskLocks';
import {
  effectiveStatuses,
  isArchivedTask,
  isReadOnlyTask,
  isTerminalStatus,
  type Task,
  type BacklogConfig,
} from './types';

export interface DeletionOptions {
  expected?: Task;
  confirmedCompleted?: boolean;
}
export function protectsCompletion(parser: BacklogParser, task: Task, config: BacklogConfig) {
  return (
    task.folder === 'completed' ||
    (task.folder === 'archive' &&
      parser.format.isUnmarkedModern() &&
      isTerminalStatus(task.status, effectiveStatuses(config.statuses)))
  );
}

function changed(): never {
  throw new Error('The selected task changed. Refresh and select it again.');
}
function verifyRecord(task: Task, expected: Task) {
  if (
    isReadOnlyTask(expected) ||
    task.id !== expected.id ||
    task.filePath !== expected.filePath ||
    task.folder !== expected.folder ||
    task.fileRevision !== expected.fileRevision
  )
    changed();
}
function verifyBytes(task: Task) {
  if (
    !fs.lstatSync(task.filePath).isFile() ||
    createHash('sha256').update(fs.readFileSync(task.filePath)).digest('hex') !== task.fileRevision
  )
    changed();
}
function checkPath(root: string, file: string) {
  const folder = path.dirname(file);
  const relative = path.relative(root, folder);
  if (
    !['tasks', 'drafts', 'archive/tasks', 'archive/drafts', 'completed'].includes(
      relative.split(path.sep).join('/')
    )
  )
    changed();
  let dir = root;
  for (const part of relative.split(path.sep)) {
    dir = path.join(dir, part);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory())
      throw new Error('Cannot move through a redirected task directory.');
  }
}

/** Install the destination exclusively, then remove the original. A failed
 * move must leave the original intact, never replace a concurrent creation. */
function move(source: string, destination: string, verify: () => void) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  verify();
  try {
    fs.linkSync(source, destination);
  } catch (error) {
    if (
      !['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(
        (error as NodeJS.ErrnoException).code ?? ''
      )
    )
      throw error;
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
  }
  try {
    verify();
    fs.unlinkSync(source);
  } catch (error) {
    try {
      fs.unlinkSync(destination);
    } catch {
      throw new Error(
        'The move failed and a second copy remains at ' +
          destination +
          '. Check both files before retrying.'
      );
    }
    throw error;
  }
}

export async function changeMembership(
  parser: BacklogParser,
  id: string,
  operation: 'archive' | 'restore' | 'delete',
  options: DeletionOptions,
  validate: (task: Task) => Promise<void>
): Promise<string> {
  const root = parser.getBacklogPath();
  const config = await parser.getConfig();
  const locks = await TaskLocks.forProject(root, config);
  const selected = await parser.getTask(id);
  if (!selected)
    throw new Error(
      'Task ' + id + ' is missing or ambiguous. Check the project with backlog doctor.'
    );
  if (options.expected) verifyRecord(selected, options.expected);
  if (isArchivedTask(selected) === (operation === 'archive')) changed();
  const draft = /^draft-/i.test(selected.id);
  const lockTarget = draft ? { ...selected, folder: 'drafts' as const } : selected;
  return locks.run({ allocate: true, tasks: [lockTarget] }, async (verify) => {
    parser.invalidateTaskCache();
    const [current, visible, settings] = await Promise.all([
      parser.getTask(id),
      parser.getVisibleTask(id),
      parser.getConfig(),
    ]);
    if (!current || !visible || isReadOnlyTask(visible) || !isDeepStrictEqual(config, settings))
      changed();
    verifyRecord(current, selected);
    const final = (task: Task) => isTerminalStatus(task.status, effectiveStatuses(config.statuses));
    if (operation === 'archive' && !draft && final(current) !== final(visible))
      throw new Error(
        'The local task and displayed status disagree about completion. Resolve the status before archiving.'
      );
    if (
      operation === 'delete' &&
      protectsCompletion(parser, current, settings) &&
      (!options.confirmedCompleted || !options.expected)
    )
      throw new Error('Deleting completed history requires additional confirmation.');
    const folder =
      operation === 'restore'
        ? draft
          ? 'drafts'
          : 'tasks'
        : draft
          ? 'archive/drafts'
          : final(current)
            ? 'completed'
            : 'archive/tasks';
    const target = path.join(root, folder, path.basename(current.filePath));
    function verifyMove() {
      verify();
      parser.format.taskEditFormat(selected!.filePath, '2.x');
      checkPath(root, selected!.filePath);
      if (operation !== 'delete') checkPath(root, target);
      verifyBytes(selected!);
    }
    verifyMove();
    await validate(current);
    verifyMove();
    if (operation === 'delete') fs.unlinkSync(current.filePath);
    else move(current.filePath, target, verifyMove);
    parser.invalidateTaskCache(current.filePath);
    if (operation !== 'delete') parser.invalidateTaskCache(target);
    return target;
  });
}
