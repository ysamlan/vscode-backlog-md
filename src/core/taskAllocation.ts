import { checkStorage } from './storagePaths';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { TASK_FOLDERS, canonicalTaskId, type BacklogConfig } from './types';

const git = promisify(execFile);
const folders = ['--', ...TASK_FOLDERS];
interface RecordInfo {
  id?: string;
  ordinal?: number;
}
interface Reservation {
  ids: Set<string>;
  ordinal?: number;
}

/** Return immutable blobs once per version, rather than invoking Git for each file. */
export async function readBlobs(cwd: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const child = execFile(
      'git',
      ['cat-file', '--batch'],
      { cwd, encoding: 'buffer', timeout: 15000, maxBuffer: 64 * 1024 * 1024 },
      (err, out) => (err ? reject(err) : resolve(out))
    );
    child.stdin?.on('error', reject);
    child.stdin?.end(ids.join('\n') + '\n');
  });
  let offset = 0;
  return ids.map((id) => {
    const end = bytes.indexOf(10, offset);
    const [key, kind, size] = bytes.toString('ascii', offset, end).split(' ');
    const length = Number(size);
    if (
      key !== id ||
      kind !== 'blob' ||
      !Number.isSafeInteger(length) ||
      end < 0 ||
      end + 1 + length >= bytes.length
    )
      throw new Error('Cannot read task data from Git.');
    offset = end + length + 2;
    return bytes.toString('utf8', end + 1, offset - 1);
  });
}

/** Fetch only on explicit allocation or assignment in a trusted project with remote operations enabled. */
export async function refreshTaskRefs(
  backlog: string,
  config: BacklogConfig,
  trusted: boolean
): Promise<void> {
  if (!trusted || config.remote_operations === false || config.check_active_branches === false)
    return;
  const remotes = await git('git', ['remote'], { cwd: backlog, timeout: 10000 });
  if (!remotes.stdout.split(/\r?\n/).includes('origin')) return;
  await git(
    'git',
    [
      'fetch',
      'origin',
      '--prune',
      '--no-tags',
      '--no-recurse-submodules',
      '--no-write-fetch-head',
      '--no-auto-maintenance',
    ],
    {
      cwd: backlog,
      timeout: 30000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
    }
  );
}

/** The allocation scope includes every live checkout even with branch reads
 * disabled. Committed tips (including uncommitted deletions) have no age limit. */
export async function gitSources(
  backlog: string,
  config: BacklogConfig,
  content?: 'docs' | 'decisions'
) {
  const run = async (args: string[]) =>
    (await git('git', args, { cwd: backlog, timeout: 10000, maxBuffer: 8 * 1024 * 1024 })).stdout;
  const root = (await run(['rev-parse', '--show-toplevel'])).trimEnd();
  const prefix = path.relative(root, fs.realpathSync(backlog));
  if (prefix.startsWith('..') || path.isAbsolute(prefix))
    throw new Error('Cannot identify the project in this checkout.');
  const linked: string[] = [];
  const worktrees = await run(['worktree', 'list', '--porcelain', '-z']);
  for (const block of worktrees.split('\0\0')) {
    const fields = block.split('\0');
    const directory = fields[0].slice('worktree '.length);
    if (!directory || fields.includes('bare') || path.resolve(directory) === path.resolve(root))
      continue;
    if (!fs.existsSync(path.join(directory, '.git')))
      throw new Error(
        'Cannot check task IDs in worktree ' +
          directory +
          '. Restore or prune it before creating a task.'
      );
    linked.push(path.join(directory, prefix));
  }
  const blobs = new Map<string, Set<string>>();
  if (config.check_active_branches !== false) {
    const refs = await run([
      'for-each-ref',
      '--format=%(objectname)',
      'refs/heads/',
      ...(config.remote_operations === false ? [] : ['refs/remotes/origin/']),
    ]);
    const tips = new Set(refs.split(/\r?\n/).filter(Boolean));
    for (const tip of tips) {
      const scope = content ? ['--', content, 'archive/' + content] : folders;
      const listing = await run(['ls-tree', '-z', '-r', tip, ...scope]);
      for (const line of listing.split('\0')) {
        const entry = content
          ? /^\d+ blob ([a-f0-9]+)\t([\s\S]+\.md)$/i.exec(line)
          : /^\d+ blob ([a-f0-9]+)\t((?:tasks|completed|archive\/tasks)\/[^/]+\.md)$/.exec(line);
        if (!entry) continue;
        const files = blobs.get(entry[1]) ?? new Set<string>();
        files.add(entry[2]);
        blobs.set(entry[1], files);
      }
    }
  }
  return { linked, blobs };
}

export async function reserveTasks(
  backlog: string,
  config: BacklogConfig,
  usesGit: boolean,
  read: (raw: string) => RecordInfo
): Promise<Reservation> {
  const ids = new Set<string>();
  const reserve = (file: string, info: RecordInfo) => {
    const name = path.basename(file, '.md').match(/^([a-z][a-z0-9_]*-\d+(?:\.\d+)*)/i)?.[1];
    if (name) ids.add(name);
    if (info.id) ids.add(String(info.id));
    if (!name && !info.id) throw new Error('Cannot check the task ID in ' + file);
  };
  const roots = [backlog];
  if (usesGit) {
    const { linked, blobs } = await gitSources(backlog, config);
    roots.push(...linked);
    const contents = await readBlobs(backlog, [...blobs.keys()]);
    let index = 0;
    for (const files of blobs.values()) {
      const info = read(contents[index++]);
      for (const file of files) reserve(file, info);
    }
  }
  let boardCount = 0;
  let last: number | undefined;
  for (const directory of roots)
    for (const folder of TASK_FOLDERS) {
      const dir = path.join(directory, folder);
      checkStorage(directory, dir);
      let files: string[];
      try {
        files = fs.readdirSync(dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
      for (const file of files) {
        if (!file.endsWith('.md')) continue;
        checkStorage(dir, file);
        const info = read(fs.readFileSync(path.join(dir, file), 'utf8'));
        reserve(file, info);
        if (directory === backlog && folder === 'tasks') {
          boardCount++;
          if (info.ordinal !== undefined && Number.isFinite(info.ordinal))
            last = Math.max(last ?? -Infinity, info.ordinal);
        }
      }
    }
  return { ids, ordinal: boardCount === 0 ? 1000 : last === undefined ? undefined : last + 1000 };
}

/** Compare numeric segments without losing precision or dropping the parent's padding. */
export function nextTaskId(ids: Iterable<string>, config: BacklogConfig, parent?: string): string {
  const prefix = (config.task_prefix || 'TASK').toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*$/.test(prefix)) throw new Error('Check the configured task prefix.');
  if (parent !== undefined && !/^[A-Z][A-Z0-9_]*-\d+(?:\.\d+)*$/i.test(parent)) {
    throw new Error('Check the parent ID before allocating a subtask.');
  }
  const start = parent ? canonicalTaskId(parent, prefix) + '.' : prefix + '-';
  let max = 0n;
  for (const id of ids) {
    const key = canonicalTaskId(id, prefix);
    if (!key.startsWith(start)) continue;
    const segment = key.slice(start.length).split('.')[0];
    if (!parent && key.includes('.')) continue;
    if (/^\d+$/.test(segment) && BigInt(segment) > max) max = BigInt(segment);
  }
  const width = config.zero_padded_ids || 0;
  if (!Number.isInteger(width) || width < 0 || width > 200)
    throw new Error('Check zero_padded_ids before allocating a task.');
  const number = String(max + 1n).padStart(parent && width ? 2 : width, '0');
  return (parent ? parent.toUpperCase() + '.' : prefix + '-') + number;
}
