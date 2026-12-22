import { isDeepStrictEqual } from 'node:util';
import { TASK_FIELDS, type Task, type TaskFieldTimes, type WorkflowEvent } from './types';
import { formatUtcTimestamp, parseStoredUtcDate } from './utcTimestamp';

function mapping(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function readFieldTimes(raw: unknown): TaskFieldTimes {
  const times: TaskFieldTimes = {};
  if (mapping(raw))
    for (const key of TASK_FIELDS) {
      const date = parseStoredUtcDate(String(raw[key] ?? ''));
      if (date) times[key] = date.toISOString();
    }
  return times;
}

/** Display readable entries, retaining the original YAML data separately for writes. */
export function readWorkflowHistory(raw: unknown): WorkflowEvent[] {
  const events: WorkflowEvent[] = [];
  if (!Array.isArray(raw)) return events;
  for (const row of raw) {
    if (!mapping(row)) continue;
    const date = parseStoredUtcDate(String(row.at ?? ''));
    if (!date) continue;
    const event: WorkflowEvent = { at: formatUtcTimestamp(date) };
    if (typeof row.from === 'string') event.from = row.from;
    if (typeof row.status === 'string') event.status = row.status;
    for (const key of ['checked', 'unchecked'] as const) {
      const lists = row[key];
      if (!mapping(lists)) continue;
      for (const list of ['ac', 'dod'] as const) {
        const values = lists[list];
        if (!Array.isArray(values)) continue;
        const numbers = values.filter((n) => Number.isInteger(n) && n > 0);
        if (numbers.length) (event[key] ??= {})[list] = numbers;
      }
    }
    if (event.status !== undefined || event.checked || event.unchecked) events.push(event);
  }
  return events;
}

export type ChecklistState = Array<[boolean, string]>;
export interface TaskState {
  status: string;
  labels: string[];
  assignee: string[];
  content: string;
  ac: ChecklistState;
  dod: ChecklistState;
  times: TaskFieldTimes;
}

/** A new board entry (including promotion) has no predecessor. Demotion records
 * the displayed status as its predecessor, even when the draft retains it. */
export function boardHistory(
  previous: WorkflowEvent[],
  status: string,
  from?: string,
  changes?: {
    before: Pick<TaskState, 'ac' | 'dod'>;
    after: Pick<TaskState, 'ac' | 'dod'>;
  },
  at = formatUtcTimestamp()
): WorkflowEvent[] {
  const event: WorkflowEvent = { at };
  if (from !== status) {
    if (from !== undefined) event.from = from;
    event.status = status;
  }
  if (changes) {
    const { before, after } = changes;
    const items: Pick<WorkflowEvent, 'checked' | 'unchecked'> = {};
    flips(items, 'ac', before.ac, after.ac);
    flips(items, 'dod', before.dod, after.dod);
    if (items.checked) event.checked = items.checked;
    if (items.unchecked) event.unchecked = items.unchecked;
  }
  return event.status !== undefined || event.checked || event.unchecked
    ? [...previous, event]
    : previous;
}

/** Match duplicates in order. Only unchanged text can be a flip. */
function flips(
  event: Pick<WorkflowEvent, 'checked' | 'unchecked'>,
  list: 'ac' | 'dod',
  before: ChecklistState,
  after: ChecklistState
) {
  const matches = new Map<string, boolean[]>();
  for (const [checked, text] of before) {
    const queue = matches.get(text) ?? [];
    queue.push(checked);
    matches.set(text, queue);
  }
  after.forEach(([checked, text], i) => {
    const previous = matches.get(text)?.shift();
    if (previous === undefined || checked === previous) return;
    const numbers = (event[checked ? 'checked' : 'unchecked'] ??= {});
    (numbers[list] ??= []).push(i + 1);
  });
}

interface HistoryData {
  field_updated_at?: unknown;
  workflow_history?: unknown;
  updated_date?: string;
}

/** Always start from the file, never persist a combined branch view. */
export function recordTaskEdit(
  data: HistoryData,
  before: TaskState,
  after: TaskState,
  input: Partial<Task>,
  visible?: Task,
  manual?: { committed: TaskState; mtime: Date },
  takeOver = false
): boolean {
  const times = { ...before.times };
  let changed = false;
  const at = formatUtcTimestamp();
  for (const field of TASK_FIELDS) {
    const stored = (state: TaskState) => Date.parse(state.times[field] ?? '') || 0;
    if (
      manual &&
      !isDeepStrictEqual(before[field], manual.committed[field]) &&
      stored(before) <= stored(manual.committed)
    ) {
      times[field] = manual.mtime.toISOString();
    }
    const explicit =
      field !== 'content' &&
      visible &&
      input[field] !== undefined &&
      !isDeepStrictEqual(visible[field], after[field]);
    // Another session can claim the same name. A confirmed takeover must
    // invalidate outstanding reviews even when the names match byte-for-byte.
    if (
      !explicit &&
      !(field === 'assignee' && takeOver) &&
      isDeepStrictEqual(before[field], after[field])
    )
      continue;
    const lastSeen = Math.max(
      Date.parse(times[field] ?? '') || 0,
      Date.parse(visible?.fieldUpdatedAt?.[field] ?? '') || 0
    );
    times[field] = new Date(Math.max(Date.now(), lastSeen + 1)).toISOString();
    changed = true;
  }
  if (data.field_updated_at !== undefined && !mapping(data.field_updated_at)) {
    throw new Error('Cannot update malformed field_updated_at.');
  }
  if (data.workflow_history !== undefined && !Array.isArray(data.workflow_history)) {
    throw new Error('Cannot update malformed workflow_history.');
  }
  if (Object.keys(times).length) data.field_updated_at = { ...data.field_updated_at, ...times };
  if (!changed) return false;
  data.updated_date = at;
  const from = input.status !== undefined && visible ? visible.status : before.status;
  data.workflow_history = boardHistory(
    data.workflow_history ?? [],
    after.status,
    from,
    { before, after },
    at
  );
  return true;
}
