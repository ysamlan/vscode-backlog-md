import { execFile } from 'node:child_process';
import { readBlobs } from './taskAllocation';
import { canonicalTaskId, type Task } from './types';
import { taskVersion, type TaskVersion } from './taskVersions';

type Files = Map<string, TaskVersion>;
interface Snapshot {
  files: Files;
  byId: Map<string, TaskVersion>;
}
export interface TaskGraph {
  head?: Snapshot;
  times: Map<string, number>;
  tips: Map<string, Snapshot>;
  bases: Map<string, Snapshot>;
}
interface Commit {
  time: number;
  parents: string[];
  boundary: boolean;
}
const folders = ['--', 'tasks', 'completed', 'archive/tasks'];
const taskPath = /^(?:tasks|archive\/tasks|completed)\/[^/]+\.md$/;

/** All tips share the history walk, file deltas and blob reads. Stop at
 * common ancestors. A branch already merged into HEAD has no changes to
 * offer, but an attached worktree can still have new edits. */
export async function taskGraph(
  cwd: string,
  tips: { head: string; directory?: string }[],
  parse: (raw: string, file: string) => Task | undefined
): Promise<TaskGraph> {
  const run = (args: string[], input?: string) =>
    new Promise<string>((resolve, reject) => {
      const child = execFile(
        'git',
        args,
        { cwd, encoding: 'utf8', timeout: 15000, maxBuffer: 64 * 1024 * 1024 },
        (err, out) => (err ? reject(err) : resolve(out))
      );
      child.stdin?.on('error', reject);
      child.stdin?.end(input);
    });
  const current = (await run(['rev-parse', '--verify', 'HEAD']).catch(() => '')).trim();
  const commits = new Map<string, Commit>();
  const walk = async (include: string[], exclude?: string) => {
    if (!include.length) return;
    const output = await run(
      ['rev-list', '--timestamp', '--parents', '--boundary', '--topo-order', '--stdin'],
      [...include, ...(exclude ? ['^' + exclude] : [])].join('\n') + '\n'
    );
    for (const line of output.trim().split('\n')) {
      const [seconds, mark, ...parents] = line.split(' ');
      if (!mark) continue;
      const id = mark.replace(/^-/, '');
      if (!commits.has(id) || !mark.startsWith('-'))
        commits.set(id, { boundary: mark.startsWith('-'), time: Number(seconds) * 1000, parents });
    }
  };
  const heads = [...new Set(tips.map((t) => t.head).filter((id) => !/^0+$/.test(id)))];
  await walk(heads, current);
  // Resolve each tip against its own fork points. Opposite merges can have
  // several best bases. Use one deterministic tree, date through all of them.
  const roots = new Map<string, Set<string>>();
  const bases = new Map<string, string>();
  for (const [id, step] of [...commits].reverse()) {
    roots.set(
      id,
      new Set(step.boundary ? [id] : step.parents.flatMap((p) => [...(roots.get(p) ?? [])]))
    );
  }
  const active = tips.filter(
    (t) => t.directory || (commits.has(t.head) && !commits.get(t.head)?.boundary)
  );
  const result: TaskGraph = { tips: new Map(), bases: new Map(), times: new Map() };
  if (!active.length) return result;
  const stops = new Set<string>();
  for (const tip of active) {
    let candidates = [...(roots.get(tip.head) ?? [])];
    if (candidates.length > 1)
      candidates = (await run(['merge-base', '--all', current, tip.head]))
        .trim()
        .split('\n')
        .sort();
    for (const root of candidates) stops.add(root);
    const base = candidates[0] ?? (tip.directory && !commits.has(tip.head) ? tip.head : undefined);
    if (base && !/^0+$/.test(base)) {
      stops.add(base);
      bases.set(tip.head, base);
      if (!commits.has(base)) commits.set(base, { boundary: true, parents: [], time: 0 });
    }
  }
  if (current) {
    const base =
      stops.size > 1
        ? (
            await run(['merge-base', '--octopus', ...stops]).catch((error) => {
              if (error.code === 1) return '';
              throw error;
            })
          ).trim()
        : [...stops][0];
    if (stops.size && base !== current) await walk([current], base);
    if (!commits.has(current)) commits.set(current, { boundary: true, parents: [], time: 0 });
  }
  const changes = new Map<string, Map<string, string>>();
  const blobs = new Set<string>();
  const edges: string[] = [];
  for (const [id, step] of commits) {
    const edits = new Map<string, string>();
    changes.set(id, edits);
    if (step.boundary) {
      const tree = await run(['ls-tree', '-r', '-z', id, ...folders]);
      for (const entry of tree.split('\0')) {
        const match = /^100\d+ blob ([a-f0-9]+)\t([\s\S]+)$/.exec(entry);
        if (match && taskPath.test(match[2])) {
          edits.set(match[2], match[1]);
          blobs.add(match[1]);
        }
      }
    } else edges.push([id, ...step.parents.slice(0, 1)].join(' '));
  }
  if (edges.length) {
    const delta = await run(
      [
        'diff-tree',
        '--stdin',
        '--root',
        '-r',
        '--relative',
        '--raw',
        '--no-abbrev',
        '--no-renames',
        '-z',
        ...folders,
      ],
      edges.join('\n') + '\n'
    );
    let edits: Map<string, string> | undefined;
    const data = delta.split('\0');
    for (let i = 0; i < data.length; i++) {
      const key = data[i];
      if (!key.startsWith(':')) {
        edits = changes.get(key);
        continue;
      }
      const file = data[++i];
      if (!taskPath.test(file)) continue;
      if (!edits) throw new Error('Cannot identify the task commit.');
      const [, mode, , blob] = key.split(' ');
      if (!mode.startsWith('100')) edits.set(file, '');
      else {
        edits.set(file, blob);
        blobs.add(blob);
      }
    }
  }
  const ids = [...blobs];
  const values = await readBlobs(cwd, ids);
  const raw = new Map(ids.map((id, i) => [id, values[i]]));
  const parsed = new Map<string, Task>();
  const states = new Map<string, Snapshot>();
  // Build parents first without recursion. Files unaffected by a commit
  // retain their prior field evidence, even on a later unrelated commit.
  const pending = [...commits.keys()];
  while (pending.length) {
    const id = pending.at(-1)!;
    if (states.has(id)) {
      pending.pop();
      continue;
    }
    const step = commits.get(id)!;
    const parents = step.boundary ? [] : step.parents;
    const missing = parents.find((parent) => !states.has(parent));
    if (missing) {
      if (!commits.has(missing)) throw new Error('Incomplete task history. Refresh the checkout.');
      pending.push(missing);
      continue;
    }
    pending.pop();
    const prior = parents.map((p) => states.get(p)!);
    const edits = changes.get(id)!;
    if (!edits.size && prior.length) {
      states.set(id, prior[0]);
      continue;
    }
    const files = new Map(prior[0]?.files);
    for (const [file, blob] of edits) {
      files.delete(file);
      if (!blob) continue;
      const text = raw.get(blob)!;
      const key = file + '\0' + blob;
      const task = parsed.get(key) ?? parse(text, file);
      if (!task) continue;
      parsed.set(key, task);
      const versions = prior.flatMap((p) => p.byId.get(canonicalTaskId(task.id)) ?? []);
      files.set(file, taskVersion(task, text, versions, step.boundary ? 0 : step.time));
    }
    states.set(id, { files, byId: indexVersions(files) });
  }
  result.head = states.get(current);
  for (const tip of active) {
    result.times.set(tip.head, commits.get(tip.head)?.time ?? 0);
    const snapshot = states.get(tip.head);
    if (snapshot) result.tips.set(tip.head, snapshot);
    const base = states.get(bases.get(tip.head) ?? '');
    if (base) result.bases.set(tip.head, base);
  }
  return result;
}

export function indexVersions(files: Files) {
  return new Map([...files.values()].map((v) => [canonicalTaskId(v.task.id), v]));
}
