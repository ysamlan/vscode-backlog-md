import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lock } from 'proper-lockfile';
import { ownerOf } from './projectFormat';
import { canonicalTaskId, type BacklogConfig, type Task } from './types';

const run = promisify(execFile);
const hash = (s: string) => createHash('sha256').update(s).digest('hex');

/** Stage beside the destination. A new name must still be free at publication.
 * For replacement the original file must still match the edit's input. */
export function publishTask(
  file: string,
  content: string,
  verify: () => void,
  original?: string
): void {
  const dir = path.dirname(file);
  if (fs.lstatSync(dir).isSymbolicLink())
    throw new Error('Cannot write through a redirected task folder.');
  const temporary = path.join(dir, '.backlog-' + randomUUID() + '.tmp');
  const previous = original !== undefined ? fs.lstatSync(file) : undefined;
  if (previous && !previous.isFile()) throw new Error('Check the task file before saving.');
  const fd = fs.openSync(temporary, 'wx', previous?.mode);
  let published = false;
  try {
    try {
      fs.writeFileSync(fd, content, 'utf8');
    } finally {
      fs.closeSync(fd);
    }
    verify();
    if (original === undefined) {
      fs.linkSync(temporary, file);
    } else {
      if (fs.readFileSync(file, 'utf8') !== original)
        throw new Error('Task changed on disk. Refresh before saving.');
      fs.renameSync(temporary, file);
      published = true;
    }
  } finally {
    if (!published) fs.unlinkSync(temporary);
  }
}
interface Checkout {
  head: string;
  version: string;
  indexLock: string;
  shared: string;
}

function headVersion(head: string, indexLock: string): string {
  if (fs.existsSync(indexLock))
    throw new Error('Git is updating this checkout. Retry when it finishes.');
  const stat = fs.statSync(head, { bigint: true });
  return [stat.ino, stat.mtimeNs, fs.readFileSync(head, 'utf8')].join(':');
}

/** The CLI hashes the repository-relative backlog directory (including a
 * nested project's prefix), and shares those locks via Git's common directory. */
async function checkout(backlog: string, config: BacklogConfig): Promise<Checkout | undefined> {
  const project = ownerOf(backlog);
  const expected = path.resolve(fs.realpathSync(project), path.relative(project, backlog));
  if (fs.realpathSync(backlog) !== expected)
    throw new Error('Cannot coordinate writes through a redirected backlog directory.');
  if (config.filesystem_only) return;
  let dir = fs.realpathSync(project);
  while (!process.env.GIT_DIR && !fs.lstatSync(path.join(dir, '.git'), { throwIfNoEntry: false })) {
    const parent = path.dirname(dir);
    if (dir === parent) return;
    dir = parent;
  }
  const { stdout } = await run(
    'git',
    ['rev-parse', '--git-common-dir', '--git-path', 'index', '--git-path', 'HEAD', '--show-prefix'],
    { cwd: backlog, timeout: 10000 }
  );
  const [common, index, headFile, prefix] = stdout.split(/\r?\n/);
  if (!common || !index || !headFile || !prefix)
    throw new Error('Cannot locate the shared Git lock for this checkout.');
  const head = path.resolve(backlog, headFile);
  const indexLock = path.resolve(backlog, index) + '.lock';
  const shared = path.join(
    fs.realpathSync(path.resolve(backlog, common)),
    'backlog.md',
    'locks',
    hash(prefix.replace(/\/$/, ''))
  );
  return { head, indexLock, shared, version: headVersion(head, indexLock) };
}

export interface LockRequest {
  content?: { kind: 'document' | 'decision'; key: string };
  allocate?: boolean;
  dependencies?: boolean;
  fields?: string[];
  tasks?: Pick<Task, 'id' | 'folder' | 'filePath'>[];
}

/** Acquire in CLI order. All locks use proper-lockfile's own heartbeat,
 * recovery and release. An edit never steals a live lock or retries a stale save. */
export class TaskLocks {
  private readonly local: string;
  private readonly shared: string;
  private constructor(
    backlog: string,
    private readonly checkout?: Checkout
  ) {
    this.local = path.join(backlog, '.locks');
    this.shared = checkout?.shared ?? this.local;
  }

  static async forProject(backlog: string, config: BacklogConfig) {
    return new TaskLocks(backlog, await checkout(backlog, config));
  }

  get usesGit() {
    return !!this.checkout;
  }

  verify() {
    const current = this.checkout;
    if (current && current.version !== headVersion(current.head, current.indexLock)) {
      throw new Error('The Git checkout changed during this edit. Reopen the task and try again.');
    }
  }

  async run<T>(request: LockRequest, work: (verify: () => void) => Promise<T> | T): Promise<T> {
    const targets = new Map<string, string>();
    const shared = (name: string) => {
      const file = path.join(this.shared, name);
      targets.set(file, file);
    };
    if (request.allocate || request.dependencies) shared('create');
    for (const id of [...new Set(request.fields?.map((id) => canonicalTaskId(id)))].sort())
      shared('fields-' + hash(id));
    for (const task of [...(request.tasks ?? [])].sort((a, b) =>
      canonicalTaskId(a.id).localeCompare(canonicalTaskId(b.id))
    )) {
      const scope = task.folder === 'drafts' ? 'draft' : 'task';
      const id =
        scope === 'draft'
          ? path.basename(task.filePath).match(/^draft-\d+(?:\.\d+)*/i)?.[0]
          : canonicalTaskId(task.id);
      if (!id || canonicalTaskId(id) !== canonicalTaskId(task.id))
        throw new Error('Draft identity changed. Check the draft filename and ID.');
      const key = id
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^\.+/, '');
      targets.set(path.join(this.local, scope + '-' + (key || 'unknown')), task.filePath);
    }
    if (request.content) {
      const { kind, key } = request.content;
      const safe = key
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^\.+/, '');
      const name = kind + '-' + (safe || 'unknown');
      const file = path.join(
        this.local,
        safe !== key || name.length > 255 || name.endsWith('.') ? kind + '-' + hash(key) : name
      );
      targets.set(file, file);
    }
    let compromised: Error | undefined;
    const verify = () => {
      if (compromised) throw compromised;
      this.verify();
    };
    const entries = [...targets];
    const acquire = async (index: number): Promise<T> => {
      verify();
      if (index === entries.length) return work(verify);
      const [directory, target] = entries[index];
      fs.mkdirSync(path.dirname(directory), { recursive: true });
      let release;
      try {
        release = await lock(target, {
          lockfilePath: directory,
          realpath: directory !== target,
          stale: 10000,
          retries:
            request.allocate && index === 0
              ? { retries: 20, factor: 1, minTimeout: 50, maxTimeout: 50 }
              : 0,
          onCompromised(error) {
            compromised = error;
          },
        });
      } catch (error) {
        throw new Error(
          'Cannot lock ' +
            path.basename(directory) +
            '. Another writer may be busy or the file changed. Refresh and retry.',
          { cause: error }
        );
      }
      try {
        return await acquire(index + 1);
      } finally {
        await release();
      }
    };
    return acquire(0);
  }
}
