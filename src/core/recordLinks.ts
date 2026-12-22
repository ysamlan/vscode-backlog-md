import * as path from 'node:path';
import { statSync } from 'node:fs';
import type { BacklogParser } from './BacklogParser';
import type { BacklogRoot } from './BacklogWorkspaceManager';
import { recordKey } from './contentRecords';
import { readDecisions } from './modernDecisions';
import { readDocuments } from './modernDocuments';
import { localPath, checkProjectStorage } from './storagePaths';
import {
  isArchivedTask,
  isReadOnlyTask,
  type Task,
  type BacklogDecision,
  type BacklogDocument,
} from './types';

type Kind = 'doc' | 'decision';
type Project = { config?: string; key: string; root: string; backlog: string };
export type LinkField = 'references' | 'documentation' | 'decisions' | 'modifiedFiles';
export type Destination = {
  url?: string;
  project?: string;
  file?: string;
  fragment?: string;
  kind?: Kind;
  record?: BacklogDecision | BacklogDocument;
};
type Entry = Required<Pick<Destination, 'kind' | 'record' | 'file' | 'project'>> & {
  key?: string;
  hidden?: boolean;
  relative: string;
};
const fields = {
  decisions: 'Governing decisions',
  documentation: 'Documentation',
  references: 'References',
  modifiedFiles: 'Modified files',
};

export function recordCatalog(parser: BacklogParser, roots?: BacklogRoot[]) {
  const backlog = parser.getBacklogPath();
  const selected = roots?.find((r) => r.backlogPath === backlog);
  if (roots && selected) {
    return new RecordCatalog(
      selected.selector ?? '.',
      roots
        .filter((r) => r.workspaceFolder.uri.fsPath === selected.workspaceFolder.uri.fsPath)
        .map((r) => ({
          root: r.projectRoot ?? r.workspaceFolder.uri.fsPath,
          key: r.selector ?? '.',
          backlog: r.backlogPath,
          config: r.configPath,
        }))
    );
  }
  if (roots) return new RecordCatalog('.', []);
  return new RecordCatalog('.', [
    { key: '.', root: parser.getProjectRoot() ?? path.dirname(backlog), backlog },
  ]);
}

function external(value: string) {
  if (!/^https?:\/\/[^/\\\s]/.test(value) || /[\\\s]/.test(value)) return;
  try {
    const url = new URL(value);
    if (url.hostname && !url.username && !url.password) return { url: value };
  } catch {
    /* Keep malformed URLs as text. */
  }
}

/** One immutable lookup per render or click. Never resolve a scoped ID in another
 * project just because the referenced project has disappeared. */
export class RecordCatalog {
  private ids = new Map<string, Map<string, Entry[]>>();
  private paths = new Map<string, Map<string, Entry[]>>();
  private cache = new Map<string, Entry[]>();
  constructor(
    readonly current: string,
    readonly projects: Project[]
  ) {}
  entries(project: string): Entry[] {
    const prior = this.cache.get(project);
    if (prior) return prior;
    const entries: Entry[] = [];
    this.cache.set(project, entries);
    const scope = this.projects.find((p) => p.key === project);
    if (!scope) return entries;
    const { root, backlog } = scope;
    try {
      checkProjectStorage(root, backlog);
      const add = (kind: Kind, record: BacklogDecision | BacklogDocument, hidden = false) => {
        const file = record.filePath;
        entries.push({
          kind,
          project,
          record,
          file,
          hidden,
          key: recordKey(kind, record.id),
          relative: path.relative(root, file).split(path.sep).join('/'),
        });
      };
      // A partial inventory cannot prove uniqueness. Isolate failures by kind.
      try {
        for (const doc of readDocuments(backlog, true, true))
          add('doc', doc, !!(doc.hidden || doc.archived));
      } catch {
        /* Leave document references unresolved. */
      }
      try {
        for (const dec of readDecisions(backlog, true)) add('decision', dec);
      } catch {
        /* Leave decision references unresolved. */
      }
    } catch {
      entries.length = 0;
    }
    const ids = new Map<string, Entry[]>();
    const paths = new Map<string, Entry[]>();
    this.ids.set(project, ids);
    this.paths.set(project, paths);
    for (const entry of entries) {
      const index = (table: Map<string, Entry[]>, key: string) => {
        const rows = table.get(key) ?? [];
        rows.push(entry);
        table.set(key, rows);
      };
      if (entry.key) index(ids, entry.key);
      index(paths, entry.relative);
      if ('path' in entry.record && entry.record.path) index(paths, entry.record.path);
    }
    return entries;
  }
  unique(entry: Entry) {
    return (
      !entry.hidden && (!entry.key || this.ids.get(entry.project)?.get(entry.key)?.length === 1)
    );
  }
  resolve(field: LinkField, raw: string, owner = this.current): Destination | undefined {
    if (!raw || raw.length > 4096 || /\p{Cc}/u.test(raw)) return;
    const value = raw.trim();
    if (field !== 'modifiedFiles' && field !== 'decisions' && /^https?:/.test(value))
      return external(value);
    const match = /^(?:([a-z0-9][a-z0-9_-]*|\.)::)?(.+)$/i.exec(
      field === 'modifiedFiles' ? value : value.replace(/^#/, '')
    );
    if (!match?.[2]) return;
    const project = match[1]?.toLowerCase() ?? owner;
    const scope = this.projects.find((p) => p.key === project);
    if (!scope) return;
    const explicitPath = match[2].startsWith('./');
    const input = match[2].replace(/^\.\//, '');
    if (
      !input ||
      /[:\\]/.test(input.split('#')[0]) ||
      input
        .split('#')[0]
        .split('/')
        .some((p) => !p || p === '.' || p === '..')
    )
      return;
    if (field !== 'modifiedFiles') {
      this.entries(project);
      // A filename may itself contain a hash. Only a single exact match can
      // be used, including any docs-relative path in documentation.
      const paths = new Map<Entry, string>();
      const parts = input.split('#');
      const [id, ...tail] = parts;
      for (let n = 1; n <= parts.length; n++) {
        const name = parts.slice(0, n).join('#');
        for (const r of this.paths.get(project)?.get(name) ?? []) {
          if (field === 'decisions' && r.kind !== 'decision') continue;
          if (field !== 'documentation' && r.relative !== name) continue;
          paths.set(r, input.slice(name.length + 1));
        }
      }
      if (!explicitPath && (field !== 'references' || /^(doc|decision)-\d+$/i.test(id))) {
        for (const kind of ['doc', 'decision'] as const) {
          if (field === 'decisions' && kind !== 'decision') continue;
          if (field === 'documentation' && kind === 'decision' && /^\d+$/.test(id)) continue;
          if (/^(doc|decision)-/i.test(id) && !id.toLowerCase().startsWith(kind + '-')) continue;
          const key = recordKey(kind, id);
          if (key)
            for (const entry of this.ids.get(project)?.get(key) ?? [])
              paths.set(entry, tail.join('#'));
        }
      }
      if (paths.size) {
        const [[r, fragment]] = [...paths];
        if (paths.size !== 1 || !this.unique(r)) return;
        return { ...r, fragment };
      }
    }
    if (field === 'decisions' || match[1]) return;
    const [name, ...tail] = input.split('#');
    if (field === 'references' && !explicitPath && !/[/.]/.test(name)) return;
    const file = path.resolve(scope.root, name);
    // Never let a missing or incomplete inventory turn an ambiguous record
    // into an ordinary file just because its literal path exists.
    const relative = path.relative(scope.backlog, file).split(path.sep).join('/');
    if (field !== 'modifiedFiles' && /^(?:archive\/)?(?:docs|decisions)\/.*\.md$/i.test(relative))
      return;
    try {
      if (localPath(scope.root, file) && statSync(file, { throwIfNoEntry: false })?.isFile()) {
        return { project, file, fragment: tail.join('#') };
      }
    } catch {
      /* A missing or inaccessible path is text. */
    }
  }
  successor(target: Destination) {
    return this.lineage(target).current;
  }
  /** A verified direct link can still be read when the chain ends in
   * an archived or missing record. Cycles invalidate the entire chain. */
  lineage(target: Destination): { direct?: Destination; current?: Destination } {
    const seen = new Set<string>();
    let current = target;
    let direct: Destination | undefined;
    while (current.kind === 'decision' && current.file && current.record) {
      if (seen.has(current.file)) return {};
      seen.add(current.file);
      const decision = current.record as BacklogDecision;
      if (!decision.supersededBy)
        return {
          direct,
          current:
            direct && !decision.archived && decision.status?.trim().toLowerCase() !== 'superseded'
              ? current
              : undefined,
        };
      const next = this.resolve('decisions', decision.supersededBy, current.project);
      if (!next) return { direct };
      direct ??= next;
      current = next;
    }
    return {};
  }
  reference(entry: Entry) {
    return (entry.project === this.current ? '' : entry.project + '::') + entry.record.id;
  }
}

export function displayTarget(target?: Destination) {
  if (!target) return;
  const d = target.kind === 'decision' ? (target.record as BacklogDecision) : undefined;
  return {
    title: target.record?.title,
    status: d?.status,
    archived: d?.archived,
    supersededBy: d?.supersededBy,
    id: target.record?.id,
    identity: JSON.stringify([
      target.project,
      target.file,
      target.url,
      target.record?.id,
      target.fragment,
    ]),
  };
}
export function taskLinks(task: Task, catalog: RecordCatalog) {
  const historical = isReadOnlyTask(task) || !!task.fieldSources?.content;
  const writable =
    catalog.projects.some((p) => p.key === catalog.current) &&
    !!task.fileRevision &&
    !historical &&
    !isArchivedTask(task) &&
    ['tasks', 'drafts'].includes(task.folder ?? '');
  const linked = new Set<string>();
  const groups = (Object.keys(fields) as LinkField[])
    .map((field) => {
      const items = (task[field] ?? []).map((value) => {
        const target = historical ? undefined : catalog.resolve(field, value);
        if (field === 'decisions' && target?.file) linked.add(target.file);
        return {
          value,
          target: displayTarget(target),
          successor: displayTarget(target && catalog.successor(target)),
        };
      });
      return { field, label: fields[field], items };
    })
    .filter((g) => g.items.length || (writable && g.field === 'decisions'));
  const choices = writable
    ? catalog.projects.flatMap((p) =>
        catalog
          .entries(p.key)
          .filter(
            (r) =>
              r.kind === 'decision' &&
              !(r.record as BacklogDecision).archived &&
              catalog.unique(r) &&
              !linked.has(r.file) &&
              catalog.resolve('decisions', catalog.reference(r))?.file === r.file
          )
          .map((r) => ({
            value: catalog.reference(r),
            title: r.record.title,
            status: (r.record as BacklogDecision).status,
            file: r.file,
          }))
      )
    : [];
  return { writable, groups: groups.filter((g) => g.items.length || choices.length), choices };
}
export type TaskLinks = ReturnType<typeof taskLinks>;
