import { fromMarkdown } from 'mdast-util-from-markdown';
import { BacklogParser } from './BacklogParser';
import { readRecord, recordKey } from './contentRecords';
import { documentSource } from './modernDocuments';
import { type RecordCatalog, type Destination } from './recordLinks';
import { localPath } from './storagePaths';
import { createHash } from 'node:crypto';
import { findSection, scanBody, sectionBodyRange } from './sectionScanner';
import { type Task, type BacklogDecision } from './types';

/** Match 2.0.5 record-links.ts on original prose offsets. Consume whole URLs
 * before scanning for IDs so query strings and fragments never become links. */
export function recordMentions(markdown: string) {
  const found = new Set<string>();
  if (!/(?:decision|doc)-\d/i.test(markdown)) return found;
  const token =
    /(?:[a-z][\w+.-]*:\/\/|www\.)[^\s<>]+|(?<![\p{L}\p{N}\p{M}_/\\.@-]|::)#?((?:(?:[a-z0-9][a-z0-9_-]*|\.)::)?(?:decision|doc)-\d+)(?![\p{L}\p{N}\p{M}_/\\@-]|\.[a-z0-9])/giu;
  const tree = fromMarkdown(markdown);
  const walk = (node: typeof tree | (typeof tree.children)[number]) => {
    if (node.type === 'link' || node.type === 'linkReference' || node.type === 'definition') return;
    if (node.type === 'text' && node.position) {
      const source = markdown.slice(node.position.start.offset, node.position.end.offset);
      for (const match of source.matchAll(token)) if (match[1]) found.add(match[1]);
    } else if ('children' in node) node.children.forEach(walk);
  };
  walk(tree);
  return found;
}
export type Relation = 'origin' | 'explicit' | 'mention' | 'predecessor' | 'successor' | 'current';
export interface RelatedRecord {
  relation: Relation;
  kind: 'doc' | 'decision' | 'task';
  project: string;
  file: string;
  id: string;
  label: string;
  title: string;
  questionIndex?: number;
  line?: number;
  revision?: string;
  archived?: boolean;
}
function questionLine(text: string, index: number) {
  const body = documentSource(text).body.replace(/\r\n/g, '\n');
  const section = findSection(scanBody(body).sections, 'questions');
  if (!section) return;
  const range = sectionBodyRange(body, section);
  const offset = body
    .slice(range.start, range.end)
    .split('\n')
    .findIndex((line) => line.trim() === '### Q' + index);
  if (offset < 0) return;
  return text.split('\n').length - body.slice(range.start).split('\n').length + offset + 1;
}
function sourceIndex(
  decision: BacklogDecision,
  task: Task,
  project: string,
  catalog: RecordCatalog
) {
  const match =
    /^(?:(\.|[a-zA-Z0-9][a-zA-Z0-9_-]*)::)?([a-zA-Z0-9][a-zA-Z0-9._-]*)#q([1-9]\d*)$/.exec(
      decision.sourceQuestion ?? ''
    );
  if (
    !match ||
    decision.promotionPending ||
    (match[1] ?? decision.sourceProject ?? catalog.current).toLowerCase() !== project
  )
    return;
  const index = Number(match[3]);
  if (!Number.isSafeInteger(index)) return;
  const q = task.questions?.find((q) => q.index === index);
  if (!q?.answer || !q.decisionId || q.promotionId !== decision.promotionId) return;
  if (catalog.resolve('decisions', q.decisionId, project)?.file === decision.filePath) return index;
  // 2.0.5 getDecisionForView also recognizes an answer that kept its
  // pre-move decision ID. Only the matching promotion proves that pairing.
  if (
    !match[1] &&
    decision.sourceProject &&
    decision.promotionId &&
    decision.sourceDecisionId &&
    !q.decisionId.includes('::') &&
    !decision.sourceDecisionId.includes('::') &&
    recordKey('decision', q.decisionId) === recordKey('decision', decision.sourceDecisionId)
  )
    return index;
}

export async function relatedRecords(
  parser: BacklogParser,
  catalog: RecordCatalog,
  file: string,
  id: string
) {
  const target = catalog
    .entries(catalog.current)
    .find((r) => r.file === file && r.record.id === id);
  if (!target || !catalog.unique(target)) return [];
  const decision = target.kind === 'decision' ? (target.record as BacklogDecision) : undefined;
  const rows = new Map<string, RelatedRecord>();
  function addRecord(d: Destination, relation: Relation) {
    if (!d.record || !d.project || !d.file || !d.kind || rows.has(d.file) || d.file === file)
      return;
    const record = d.record;
    const label = record.id || ('path' in record ? record.path : undefined);
    if (!label) return;
    rows.set(d.file, {
      relation,
      kind: d.kind,
      project: d.project,
      file: d.file,
      id: record.id,
      label: (d.project === catalog.current ? '' : d.project + '::') + label,
      title: record.title,
      archived: 'archived' in record && !!record.archived,
    });
  }
  if (decision?.supersededBy) {
    const { current, direct } = catalog.lineage(target);
    if (direct) addRecord(direct, 'successor');
    if (current) addRecord(current, 'current');
  }
  for (const project of catalog.projects) {
    const owner = project.key;
    const local = owner === catalog.current;
    if (!local && !target.key) continue;
    const reader = local
      ? parser
      : new BacklogParser(project.backlog, project.config, project.root);
    if (reader.format.resolve() !== '2.x') continue;
    const matches = (d?: Destination) => d?.file === file && d.project === catalog.current;
    const mentions = (text: string) => {
      if (!target.key || (!local && !text.includes('::'))) return false;
      for (const ref of recordMentions(text))
        if (matches(catalog.resolve('references', ref, owner))) return true;
      return false;
    };
    // This is a working-copy record. Never substitute the board's merged
    // content, remote branch or another checkout for a local referring task.
    const source = decision?.sourceQuestion?.split('#')[0].split('::').at(-1);
    const [tasks, origin] = await Promise.all([
      reader.getTasks().catch(() => []),
      source ? reader.getTask(source).catch(() => undefined) : undefined,
    ]);
    for (const task of tasks) {
      if (!task.fileRevision || !localPath(project.root, task.filePath)) continue;
      try {
        const text = readRecord(task.filePath);
        if (createHash('sha256').update(text).digest('hex') !== task.fileRevision) continue;
        const questionIndex =
          decision && origin?.filePath === task.filePath
            ? sourceIndex(decision, task, owner, catalog)
            : undefined;
        const explicit = (['decisions', 'references', 'documentation'] as const).some((field) =>
          task[field]?.some((value) => matches(catalog.resolve(field, value, owner)))
        );
        if (
          !questionIndex &&
          !explicit &&
          (!/(?:doc|decision)-\d/i.test(text) || !mentions(documentSource(text).body))
        )
          continue;
        rows.set(task.filePath, {
          relation: questionIndex ? 'origin' : explicit ? 'explicit' : 'mention',
          kind: 'task',
          project: owner,
          file: task.filePath,
          id: task.id,
          label: (local ? '' : owner + '::') + task.id,
          title: task.title,
          questionIndex,
          line: questionIndex ? questionLine(text, questionIndex) : undefined,
          revision: task.fileRevision,
        });
      } catch {
        /* Skip records that disappeared or changed while indexing. */
      }
    }
    for (const entry of catalog.entries(owner)) {
      if (entry.file === file || !catalog.unique(entry)) continue;
      const other = entry.kind === 'decision' ? (entry.record as BacklogDecision) : undefined;
      if (
        decision &&
        other?.supersededBy &&
        matches(catalog.resolve('decisions', other.supersededBy, owner)) &&
        catalog.lineage(entry).direct
      ) {
        addRecord(entry, 'predecessor');
        continue;
      }
      if (!target.key || other?.archived) continue;
      try {
        if (mentions(documentSource(readRecord(entry.file)).body)) addRecord(entry, 'mention');
      } catch {
        /* An unavailable source is not a navigation target. */
      }
    }
  }
  return [...rows.values()].sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { numeric: true })
  );
}
