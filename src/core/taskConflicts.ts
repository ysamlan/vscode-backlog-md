import * as fs from 'node:fs';
import * as path from 'node:path';
import { GitBranchService } from './GitBranchService';
import { canonicalTaskId, type TaskConflict, type Task, type BacklogConfig } from './types';
import { parseStoredUtcDate } from './utcTimestamp';

export const TASK_FOLDERS = ['tasks', 'completed', 'archive/tasks'];
interface Claim {
  source: string;
  head: string;
  file: string;
  // Only committed records require a Git read to open the file.
  ref?: string;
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
): Promise<{ conflicts: TaskConflict[]; claimed: Set<string> }> {
  const claims = new Map<string, Claim[]>();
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
    for (const { directory, head, ref } of linked) {
      if (!directory) {
        for (const file of await git.taskTree(head)) {
          const id = filenameId(file);
          if (id) add(id, { file, source: ref, ref, head });
        }
        continue;
      }
      for (const folder of TASK_FOLDERS) {
        const dir = path.join(directory, folder);
        if (!fs.existsSync(dir)) continue;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
          const file = path.join(dir, entry.name);
          const task = parse(fs.readFileSync(file, 'utf8'), file);
          const id = task?.id ?? filenameId(file);
          if (id) add(id, { file, source: directory, head });
        }
      }
    }
  }
  const conflicts: TaskConflict[] = [];
  const history = new Ancestry(git, parse);
  for (const [id, group] of claims) {
    if (group.length < 2) continue;
    let ambiguous = new Set(group.map((c) => c.source)).size !== group.length;
    for (let i = 1; i < group.length && !ambiguous; i++)
      ambiguous = !(await history.sameRecord(group[0], group[i], id));
    if (!ambiguous) continue;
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
  return { conflicts, claimed: new Set(claims.keys()) };
}
