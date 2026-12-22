import { checkStorage } from './storagePaths';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { taskGraph } from './taskGraph';
import { localVersion, resolveFields, taskVersion, type TaskVersion } from './taskVersions';
import { GitBranchService } from './GitBranchService';
import {
  TASK_FOLDERS,
  TASK_FIELDS,
  canonicalTaskId,
  type TaskConflict,
  type Task,
  type BacklogConfig,
} from './types';
import { parseStoredUtcDate } from './utcTimestamp';

interface Claim {
  source: string;
  head: string;
  file: string;
  // Only committed records require a Git read to open the file.
  ref?: string;
  version?: TaskVersion;
  inherited?: boolean;
}

function filenameId(file: string): string | undefined {
  return path.basename(file, '.md').match(/^([a-z][a-z0-9_]*-\d+(?:\.\d+)*)(?: - |$)/i)?.[1];
}

/** Compare the two claimants' common tree, which can be newer than this
 * checkout's fork point. Cache each comparison across all the IDs it covers. */
class Ancestry {
  private bases = new Map<string, Set<string>>();
  constructor(
    private git: GitBranchService,
    private parse: (text: string, file: string) => Task | undefined
  ) {}
  private async read(claim: Claim) {
    return claim.ref
      ? this.git.readFileFromBranch(claim.head, './' + claim.file)
      : fs.readFileSync(claim.file, 'utf8');
  }
  async sameRecord(a: Claim, b: Claim, id: string): Promise<boolean> {
    if (a.source === b.source) return false;
    const pair = [a.head, b.head].sort().join(':');
    let inherited = this.bases.get(pair);
    if (!inherited) {
      const files = await this.git.commonTaskTree(a.head, b.head);
      inherited = new Set(
        files.flatMap((file) => {
          const key = filenameId(file);
          return key ? [canonicalTaskId(key)] : [];
        })
      );
      this.bases.set(pair, inherited);
    }
    const title = (claim: Claim) => path.basename(claim.file).replace(/^\S+ - /, '');
    if (inherited.has(id) && title(a) === title(b)) return true;
    const [left, right] = await Promise.all([this.read(a), this.read(b)]);
    if (left === null || right === null) return false;
    if (left === right) return true;
    if (!inherited.has(id)) {
      const revisions = (claim: Claim) =>
        this.git.taskRevisions(
          claim.head,
          claim.ref ? claim.file : path.relative(claim.source, claim.file)
        );
      const [first, second] = await Promise.all([revisions(a), revisions(b)]);
      return [...first].some((key) => second.has(key));
    }
    const created = (text: string, file: string) => {
      const date = this.parse(text, file)?.createdAt;
      const time = date?.includes(':') ? parseStoredUtcDate(date)?.getTime() : undefined;
      return time === undefined ? undefined : Math.floor(time / 1000);
    };
    const date = created(left, a.file);
    return date !== undefined && date === created(right, b.file);
  }
}

export async function taskConflicts(
  backlog: string,
  local: Task[],
  config: BacklogConfig,
  modern: boolean,
  parse: (text: string, file: string) => Task | undefined
): Promise<{ conflicts: TaskConflict[]; claimed: Set<string>; resolved: Task[] }> {
  const claims = new Map<string, Claim[]>();
  const resolved: Task[] = [];
  const add = (value: string, claim: Claim) => {
    const id = canonicalTaskId(value, config.task_prefix || 'TASK');
    const group = claims.get(id) ?? [];
    group.push(claim);
    claims.set(id, group);
  };
  for (const task of local) add(task.id, { source: backlog, head: 'HEAD', file: task.filePath });
  const git = new GitBranchService(fs.existsSync(backlog) ? fs.realpathSync(backlog) : backlog);
  if (modern && !config.filesystem_only && config.check_active_branches !== false) {
    const linked = await git.linkedBacklogs(
      config.active_branch_days,
      config.remote_operations !== false
    );
    if (linked.length) {
      const graph = await taskGraph(fs.realpathSync(backlog), linked, parse);
      const localIds = new Set(claims.keys());
      for (const { directory, head, ref } of linked) {
        const tip = graph.tips.get(head);
        if (!tip && !directory) continue;
        const baseline = graph.bases.get(head);
        const records = new Map<string, TaskVersion>();
        if (directory) {
          for (const folder of TASK_FOLDERS) {
            const dir = path.join(directory, folder);
            checkStorage(directory, dir);
            if (!fs.existsSync(dir)) continue;
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
              if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
              const file = path.join(dir, entry.name);
              const raw = fs.readFileSync(file, 'utf8');
              const task = parse(raw, file);
              if (!task) continue;
              const parent = tip?.byId.get(canonicalTaskId(task.id));
              records.set(
                folder + '/' + entry.name,
                taskVersion(task, raw, parent ? [parent] : [], fs.statSync(file).mtimeMs)
              );
            }
          }
        } else if (tip) for (const [file, version] of tip.files) records.set(file, version);
        const facts = new Map<string, Pick<Task, 'status' | 'id'> | null>();
        for (const { task } of records.values()) {
          const id = canonicalTaskId(task.id);
          facts.set(id, facts.has(id) ? null : { id: task.id, status: task.status });
        }
        const branch = ref.replace(/^refs\/(heads|remotes)\//, '');
        for (const [relative, row] of records) {
          const id = canonicalTaskId(row.task.id);
          const inherited = baseline?.byId.get(id);
          if (
            facts.get(id) !== null &&
            inherited &&
            (!localIds.has(id) ||
              (baseline?.files.get(relative)?.revision === row.revision &&
                TASK_FIELDS.every((key) => row.fields[key] === inherited.fields[key])))
          )
            continue;
          const file = directory ? path.join(directory, relative) : relative;
          const source = {
            path: relative,
            branch,
            commit: head,
            worktree: directory,
            revision: row.revision,
          };
          const deps = row.task.dependencies.map((dep) => canonicalTaskId(dep, id.split('-')[0]));
          const task: Task = {
            ...row.task,
            lastModified:
              directory && tip?.files.get(relative)?.revision !== row.revision
                ? fs.statSync(file).mtime
                : new Date(graph.times.get(head) ?? 0),
            folder: relative.startsWith('tasks/') ? 'tasks' : 'archive',
            filePath: directory ? file : backlog + ':' + ref + ':' + file,
            branch,
            source: ref.startsWith('refs/remotes/') ? 'remote' : 'local-branch',
            fieldSources: { content: source },
            sourceDependencies: deps.length
              ? Object.fromEntries(deps.map((key) => [key, facts.get(key) ?? null]))
              : undefined,
          };
          const group = claims.get(id);
          const localClaim = group?.find((c) => c.source === backlog);
          if (localClaim && !localClaim.version) {
            const raw = fs.readFileSync(localClaim.file, 'utf8');
            const localTask = parse(raw, localClaim.file);
            if (localTask) {
              const version = localVersion(
                localTask,
                raw,
                graph.head?.byId.get(id),
                fs.statSync(localClaim.file).mtimeMs
              );
              localClaim.version = {
                ...version,
                task: local.find((t) => t.filePath === localClaim.file)!,
              };
            }
          }
          add(id, {
            source: directory ?? ref,
            ref: directory ? undefined : ref,
            head,
            file,
            version: { ...row, task, source },
            inherited: !!inherited,
          });
        }
      }
    }
  }
  const conflicts: TaskConflict[] = [];
  const history = new Ancestry(git, parse);
  for (const [id, group] of claims) {
    let ambiguous = new Set(group.map((c) => c.source)).size !== group.length;
    for (let i = 1; i < group.length && !ambiguous; i++)
      ambiguous =
        !(
          group[0].source === backlog &&
          group[i].inherited &&
          path.basename(group[0].file) === path.basename(group[i].file)
        ) && !(await history.sameRecord(group[0], group[i], id));
    if (!ambiguous) {
      const versions = group.flatMap((c) => c.version ?? []);
      const localClaim = group.find((c) => c.source === backlog);
      if (localClaim && localClaim.version?.task.folder !== 'tasks') continue;
      if (!localClaim) {
        const newest = versions.reduce((a, b) => {
          const byTime = Number(a.task.lastModified) - Number(b.task.lastModified);
          return byTime > 0 || (!byTime && a.task.folder === 'tasks') ? a : b;
        });
        if (newest.task.folder !== 'tasks') continue;
      }
      const active = versions.filter((v) => v.task.folder === 'tasks');
      if (active.length) resolved.push(resolveFields(active));
      continue;
    }
    const files = group
      .map(({ source, file, head, ref }) =>
        ref
          ? {
              path: backlog + ':' + ref + ':' + file,
              label: ref.replace(/^refs\/(heads|remotes)\//, '') + ':' + file,
              revision: head,
              relative: file,
            }
          : { path: file, label: source === backlog ? path.relative(backlog, file) : file }
      )
      .sort((a, b) => a.label.localeCompare(b.label));
    conflicts.push({ id, files });
  }
  conflicts.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  return { conflicts, claimed: new Set(claims.keys()), resolved };
}
