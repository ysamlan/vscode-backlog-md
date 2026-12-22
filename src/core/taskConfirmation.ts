import { isDeepStrictEqual } from 'node:util';
import type { BacklogParser } from './BacklogParser';
import type { ChecklistState } from './taskHistory';
import { isTerminalStatus, type Task } from './types';

export type ConfirmChange = (prompt: string, owner: BacklogParser, id: string) => Promise<boolean>;
export class TaskChangeCancelled extends Error {
  constructor() {
    super('Change cancelled.');
  }
}

/** A confirmation is local to this invocation. No token comes from a webview. */
export class ReviewRequired extends Error {
  constructor(
    readonly id: string,
    readonly evidence: string,
    message: string
  ) {
    super(message);
  }
}

type Change = {
  task?: Task;
  visible?: Task;
  id: string;
  statuses: readonly string[];
  status?: string;
  previous?: string;
  assignee?: string[];
  ac: ChecklistState;
  proposal: unknown;
};
export type CheckChange = (change: Change) => { takeOver: boolean } | undefined;

function check(change: Change, accepted?: ReviewRequired) {
  const { task, visible, id, statuses, status, previous, assignee, ac } = change;
  const holder = visible ?? task;
  const prompts: string[] = [];
  if (assignee !== undefined && holder?.assignee.length) {
    const action = assignee.length
      ? 'Replace the assignment with ' + assignee.join(', ') + '?'
      : 'Remove the assignment?';
    prompts.push('Assigned to ' + holder.assignee.join(', ') + '. ' + action);
  }
  if (status && isTerminalStatus(status, statuses) && !isTerminalStatus(previous, statuses)) {
    const open = ac.flatMap(([checked], i) => (checked ? [] : [i + 1]));
    if (open.length)
      prompts.push(
        'Unchecked acceptance criteria ' + open.join(', ') + '. Move to “' + status + '” anyway?'
      );
  }
  if (!accepted && !prompts.length) return;
  const message = (task?.id ?? id) + ' · ' + prompts.join(' ');
  const evidence = JSON.stringify([
    id,
    task?.filePath,
    task?.fileRevision,
    holder?.createdAt,
    holder?.assignee,
    holder?.status,
    holder?.fieldUpdatedAt,
    holder?.fieldSources,
    statuses,
    status,
    previous,
    ac,
    change.proposal,
  ]);
  if (!accepted) throw new ReviewRequired(task?.id ?? id, evidence, message);
  if (accepted.evidence !== evidence || message !== accepted.message)
    throw new Error('The task or assignment changed during confirmation. Review it again.');
  return { takeOver: assignee !== undefined && !!holder?.assignee.length };
}

/** Unwind the entire operation, including lock releases, before opening a
 * prompt. A second pass must meet the same guard even if a prompt is no
 * longer necessary, for example when another writer cleared the holder. */
export async function reviewChange<T>(
  parser: BacklogParser,
  confirm: ConfirmChange | undefined,
  attempt: (check: CheckChange) => Promise<T>
): Promise<T> {
  const settings = await parser.getConfig();
  try {
    return await attempt((change) => check(change));
  } catch (error) {
    if (!(error instanceof ReviewRequired) || !confirm) throw error;
    if (!(await confirm(error.message, parser, error.id))) throw new TaskChangeCancelled();
    parser.format.taskEditFormat(undefined, '2.x');
    if (!isDeepStrictEqual(settings, await parser.getConfig()))
      throw new Error('Project settings changed during confirmation. Review the change again.', {
        cause: error,
      });
    parser.invalidateTaskCache();
    return attempt((change) => check(change, error));
  }
}
