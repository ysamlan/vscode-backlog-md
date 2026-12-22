import { createHash } from 'node:crypto';
import {
  TASK_FIELDS,
  type Task,
  type TaskField,
  type FieldSource,
  type TaskFieldTimes,
} from './types';
import { parseStoredUtcDate } from './utcTimestamp';

interface Evidence {
  time: number;
  sequence: number;
  revision: string;
}
export interface TaskVersion {
  task: Task;
  revision: string;
  content: string;
  fields: Record<TaskField, Evidence>;
  source?: FieldSource;
}

function compare(a: Evidence, b: Evidence) {
  return (
    a.time - b.time ||
    a.sequence - b.sequence ||
    (a.revision === b.revision ? 0 : a.revision < b.revision ? 1 : -1)
  );
}
function stamp(task: Task, key: TaskField) {
  return Date.parse(task.fieldUpdatedAt?.[key] ?? '') || 0;
}

/** A field inherits the change that supplied it, even across a merge or
 * unrelated edits. A reverted value with an old clock is a new change. */
export function taskVersion(
  task: Task,
  raw: string,
  parents: TaskVersion[],
  at: number
): TaskVersion {
  const revision = createHash('sha256').update(raw).digest('hex');
  const body = raw
    .replaceAll('\r\n', '\n')
    .replace(/^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/, '')
    .trim();
  const content = JSON.stringify([
    task.id,
    task.title,
    task.createdAt,
    task.reporter,
    task.dueDate,
    task.milestone,
    task.dependencies,
    task.references ?? [],
    task.documentation ?? [],
    task.decisions ?? [],
    task.modifiedFiles ?? [],
    task.parentTaskId,
    task.subtasks ?? [],
    task.priority,
    task.type,
    task.onStatusChange,
    body,
  ]);
  const fields = {} as TaskVersion['fields'];
  for (const key of TASK_FIELDS) {
    const clock = stamp(task, key);
    let inherited: Evidence | undefined;
    for (const parent of parents) {
      if (stamp(parent.task, key) !== clock) continue;
      if (
        key === 'content'
          ? content !== parent.content
          : JSON.stringify(task[key]) !== JSON.stringify(parent.task[key])
      )
        continue;
      if (!inherited || compare(parent.fields[key], inherited) > 0) inherited = parent.fields[key];
    }
    if (inherited) {
      fields[key] = inherited;
      continue;
    }
    const time = clock && parents.every((p) => clock > stamp(p.task, key)) ? clock : at;
    const sequence = time
      ? Math.max(
          0,
          ...parents.map((p) => (p.fields[key].time === time ? p.fields[key].sequence + 1 : 0))
        )
      : 0;
    fields[key] = { time, sequence, revision };
  }
  return { task, fields, content, revision };
}
export function localVersion(
  task: Task,
  raw: string,
  parent: TaskVersion | undefined,
  mtime: number
) {
  const fallback =
    !parent && task.updatedAt ? parseStoredUtcDate(task.updatedAt)?.getTime() : undefined;
  return taskVersion(task, raw, parent ? [parent] : [], fallback ?? mtime);
}

/** Resolve a row for display only. A writer must start from the local file. */
export function resolveFields(rows: TaskVersion[]): Task {
  const local = rows.find((row) => !row.source)?.task;
  if (rows.length === 1) return local ?? { ...rows[0].task, checkoutDependency: null };
  const sources: NonNullable<Task['fieldSources']> = {};
  const times: TaskFieldTimes = {};
  let latest = 0;
  const winner = (key: TaskField) => {
    const best = rows.reduce((a, b) => {
      const order = compare(a.fields[key], b.fields[key]);
      return order > 0 || (!order && b.source) ? a : b;
    });
    if (best.source) sources[key] = best.source;
    const time = best.fields[key].time;
    if (time > 0) {
      times[key] = new Date(time).toISOString();
      latest = Math.max(time, latest);
    }
    return best.task;
  };
  const task: Task = {
    ...winner('content'),
    status: winner('status').status,
    assignee: winner('assignee').assignee,
    labels: winner('labels').labels,
    fieldUpdatedAt: times,
    fieldSources: sources,
  };
  if (latest) task.lastModified = new Date(latest);
  const events = new Map(
    rows.flatMap((row) =>
      (row.task.workflowHistory ?? []).map((event) => [JSON.stringify(event), event] as const)
    )
  );
  if (events.size)
    task.workflowHistory = [...events.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (!local) task.checkoutDependency = null;
  else {
    task.ordinal = local.ordinal;
    if (sources.status || sources.content) {
      const { id, title, status, dependencies } = local;
      task.checkoutDependency = { id, title, status, dependencies };
    }
  }
  return task;
}
