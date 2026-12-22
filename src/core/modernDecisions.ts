import { taskIdsEqual } from './types';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { stringify } from 'yaml';
import { documentSource, patchRecord } from './modernDocuments';
import { readRecord, recordFiles, recordKey, findRecord } from './contentRecords';
import type { BacklogConfig, BacklogDecision, Task } from './types';
import { decisionSectionRanges, type DecisionKey } from './sectionScanner';
import { normalizeStoredTimestamp } from './utcTimestamp';

export function decisionStatuses(config: BacklogConfig) {
  const raw = config.decision_statuses;
  if (raw != null && !Array.isArray(raw))
    throw new Error('Check decision_statuses in the project configuration.');
  const choices = (raw ?? []).map((name) => String(name).trim()).filter(Boolean);
  return choices.length ? choices : ['proposed', 'accepted', 'rejected', 'superseded'];
}

function resolveStatus(config: BacklogConfig, input?: string) {
  const choices = decisionStatuses(config);
  const key = (s: string) => s.toLowerCase().replace(/\s+/g, '');
  const match = choices.find((s) => key(s) === key(input ?? 'proposed'));
  if (match) return match;
  if (input === undefined) return choices[0];
  throw new Error('Invalid decision status. Choose from ' + choices.join(', ') + '.');
}

export function parseModernDecision(source: string, filePath: string): BacklogDecision | undefined {
  const { data, body } = documentSource(source);
  const id = String(data.id || '');
  if (!id && !data.title && !/^decision-/i.test(path.basename(filePath))) return;
  if (!recordKey('decision', id) || /[\\/]/.test(id))
    throw new Error('Invalid decision ID in ' + filePath);
  const record: BacklogDecision = {
    id,
    filePath,
    title: String(data.title || id),
    status: String(data.status || 'proposed'),
    modern: true,
  };
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  record.date = text(data.date);
  record.updatedDate = text(data.updated_date);
  record.supersededBy = data.superseded_by ? String(data.superseded_by) : undefined;
  record.sourceQuestion = text(data.source_question);
  record.sourceProject = text(data.source_project);
  record.sourceDecisionId = text(data.source_decision);
  record.promotionId = text(data.answer_promotion);
  const pending = data.promotion_pending;
  if (
    pending &&
    typeof pending === 'object' &&
    'sourceHash' in pending &&
    typeof pending.sourceHash === 'string' &&
    'sourceFile' in pending &&
    typeof pending.sourceFile === 'string'
  )
    record.promotionPending = true;
  for (const { key, bodyStart, bodyEnd } of decisionSectionRanges(body)) {
    record[key] ??= body.slice(bodyStart, bodyEnd).replace(/\r\n/g, '\n').trim();
  }
  return record;
}

export function readDecisions(root: string, strict = false) {
  const decisions: BacklogDecision[] = [];
  for (const archived of [false, true]) {
    const dir = archived ? path.join(root, 'archive') : root;
    if (archived && fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
      if (strict) throw new Error('Cannot check a linked archive.');
      continue;
    }
    for (const file of recordFiles(path.join(dir, 'decisions'), strict, false)) {
      try {
        const dec = parseModernDecision(readRecord(file), file);
        if (!dec) continue;
        if (archived) dec.archived = true;
        decisions.push(dec);
      } catch (error) {
        if (strict) throw new Error('Cannot check ' + file, { cause: error });
      }
    }
  }
  return decisions.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

/** A promoted answer must point back to this exact task and promotion.
 * Qualified references can only be verified in the owning workspace. */
export function answerDecision(
  records: BacklogDecision[],
  taskId: string,
  q: import('./types').TaskQuestion
) {
  if (!q.answer || !q.decisionId || q.decisionId.includes('::')) return;
  let decision;
  try {
    decision = findRecord('decision', records, q.decisionId);
  } catch {
    return;
  }
  const source = /^([^#]+)#q([1-9]\d*)$/.exec(decision?.sourceQuestion ?? '');
  if (
    !decision ||
    decision.sourceProject ||
    decision.promotionPending ||
    !source ||
    !taskIdsEqual(source[1], taskId) ||
    Number(source[2]) !== q.index ||
    decision.promotionId !== q.promotionId
  )
    return;
  return {
    title: decision.title,
    status: decision.status ?? 'proposed',
    archived: decision.archived,
  };
}

export interface DecisionLinks {
  sourceTask?: string;
  successor?: string;
}

/** Unavailable provenance is display text only. Never resolve a qualified
 * workspace reference as a same-named local record. */
export async function decisionLinks(
  all: BacklogDecision[],
  id: string,
  task: (id: string) => Promise<Task | undefined>
): Promise<DecisionLinks> {
  const result: DecisionLinks = {};
  const current = findRecord('decision', all, id);
  if (!current) return result;
  if (current.supersededBy && !current.supersededBy.includes('::')) {
    try {
      const visited = new Set([current]);
      let cursor = current;
      let successor: string | undefined;
      while (cursor.supersededBy) {
        const next = findRecord('decision', all, cursor.supersededBy);
        if (!next || visited.has(next)) {
          successor = undefined;
          break;
        }
        visited.add(next);
        successor ??= next.id;
        cursor = next;
      }
      if (successor) result.successor = successor;
    } catch {
      /* Duplicate successor, leave the stored ID visible. */
    }
  }
  const match = /^([a-zA-Z]+-[a-zA-Z0-9]+(?:[._-][a-zA-Z0-9]+)*|\d+(?:\.\d+)*)#q([1-9]\d*)$/.exec(
    current.sourceQuestion ?? ''
  );
  if (
    match &&
    !current.sourceProject &&
    !current.promotionPending &&
    Number.isSafeInteger(Number(match[2]))
  ) {
    const owner = await task(match[1]);
    const question = owner?.questions?.find((q) => q.index === Number(match[2]));
    if (
      owner &&
      question?.answer &&
      question.decisionId &&
      recordKey('decision', question.decisionId) === recordKey('decision', current.id) &&
      question.promotionId === current.promotionId
    )
      result.sourceTask = owner.id;
  }
  return result;
}

type SectionEdits = Partial<Record<DecisionKey, string>>;
type SetSections = (body: string, updates: SectionEdits, id: string, newline?: string) => string;
type Changes = SectionEdits & { title?: string; status?: string };

export function newDecision(
  id: string,
  title: string,
  changes: Changes,
  config: BacklogConfig,
  now: string,
  sections: SetSections
) {
  const fields = stringify(
    { id, title, date: now, status: resolveStatus(config, changes.status) },
    { lineWidth: 0, compat: 'yaml-1.1' }
  );
  return (
    '---\n' +
    fields +
    '---\n' +
    sections(
      '',
      {
        context: changes.context ?? '',
        decision: changes.decision ?? '',
        consequences: changes.consequences ?? '',
        alternatives: changes.alternatives,
      },
      id
    )
  );
}

export function editDecision(
  source: string,
  current: BacklogDecision,
  changes: Changes,
  config: BacklogConfig,
  now: string,
  sections: SetSections
) {
  if (current.archived) throw new Error('Archived decisions are read-only.');
  const original = documentSource(source);
  const { body } = original;
  const newline = original.open.endsWith('\r\n') ? '\r\n' : '\n';
  const patch: Record<string, unknown> = {};
  if (changes.title !== undefined) {
    if (!changes.title.trim()) throw new Error('A decision title is required.');
    if (changes.title !== current.title) patch.title = changes.title;
  }
  if (changes.status !== undefined) {
    const status = resolveStatus(config, changes.status);
    if (status !== current.status) patch.status = status;
  }
  const values: SectionEdits = {};
  for (const key of ['context', 'decision', 'consequences', 'alternatives'] as const) {
    if (changes[key] !== undefined && changes[key] !== (current[key] ?? ''))
      values[key] = changes[key];
  }
  // First-write marker migration itself is an edit in 2.x.
  const next = sections(body, values, current.id, newline);
  if (next === body && !Object.keys(patch).length) return source;
  if (current.date && normalizeStoredTimestamp(current.date) !== current.date)
    patch.date = normalizeStoredTimestamp(current.date);
  patch.updated_date = now;
  return patchRecord({ ...original, newline }, patch, next);
}
