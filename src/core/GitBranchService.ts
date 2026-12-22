import { execFile } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';

const execFileAsync = promisify(execFile);

/**
 * Information about a git branch
 */
export interface BranchInfo {
  name: string;
  lastCommitDate: Date;
  isRemote: boolean;
}

/**
 * Service for cross-branch git operations using child_process.
 * Uses async execFile with args array (no shell) for safety and performance.
 */
export class GitBranchService {
  constructor(private workspaceRoot: string) {}

  /** Live worktrees supersede their branch tips. Other active branches are read
   * from immutable refs, without fetching or checking anything out. */
  async linkedBacklogs(
    days = 0,
    includeRemote = true
  ): Promise<Array<{ directory?: string; ref: string; head: string }>> {
    let top: string;
    try {
      top = (await this.execGit(['rev-parse', '--show-toplevel'])).trimEnd();
    } catch {
      return [];
    }
    const prefix = path.relative(top, this.workspaceRoot);
    if (prefix.startsWith('..') || path.isAbsolute(prefix)) return [];
    const output = await this.execGit(['worktree', 'list', '--porcelain', '-z']);
    const sources: Array<{ directory?: string; ref: string; head: string }> = [];
    const checkedOut = new Set<string>();
    for (const block of output.split('\0\0')) {
      const fields = block.split('\0');
      const root = fields[0].slice('worktree '.length);
      const head = fields.find((field) => field.startsWith('HEAD '))?.slice(5);
      const ref = fields.find((field) => field.startsWith('branch '))?.slice(7);
      if (ref) checkedOut.add(ref);
      if (!root || !head || path.resolve(root) === path.resolve(top) || fields.includes('bare'))
        continue;
      sources.push({ directory: path.join(root, prefix), ref: ref ?? root, head });
    }
    const refs = await this.execGit([
      'for-each-ref',
      '--format=%(objectname) %(refname) %(committerdate:unix) %(symref)',
      'refs/heads/',
      ...(includeRemote ? ['refs/remotes/origin/'] : []),
    ]);
    const cutoff = Math.floor(Date.now() / 86400000) * 86400000 - days * 86400000;
    for (const line of refs.split('\n')) {
      const [head, ref, at, symbolic] = line.split(' ');
      if (!head || !ref || symbolic || checkedOut.has(ref)) continue;
      if (days > 0 && Number(at) * 1000 < cutoff) continue;
      sources.push({ ref, head });
    }
    const name = (ref: string) => ref.replace(/^refs\/(heads|remotes)\//, '');
    return sources.sort(
      (a, b) => name(a.ref).localeCompare(name(b.ref)) || a.ref.localeCompare(b.ref)
    );
  }

  async checkoutPaths(): Promise<{ head: string; common: string } | undefined> {
    const paths = await this.execGit(['rev-parse', '--git-path', 'HEAD', '--git-common-dir']).catch(
      () => ''
    );
    const [head, common] = paths.trimEnd().split(/\r?\n/);
    if (head && common)
      return {
        head: path.resolve(this.workspaceRoot, head),
        common: path.resolve(this.workspaceRoot, common),
      };
  }

  async taskTree(revision: string): Promise<string[]> {
    const files = await this.execGit([
      'ls-tree',
      '-r',
      '-z',
      '--name-only',
      revision,
      '--',
      'tasks',
      'completed',
      'archive/tasks',
    ]);
    return files
      .split('\0')
      .filter((file) => /^(?:tasks|archive\/tasks|completed)\/[^/]+\.md$/.test(file));
  }

  async commonTaskTree(left: string, right: string): Promise<string[]> {
    const base =
      left === right
        ? left
        : (await this.execGit(['merge-base', left, right]).catch(() => '')).trim();
    return base ? this.taskTree(base) : [];
  }

  /** A squash merge can carry the same file revision across unrelated commits. */
  async taskRevisions(head: string, file: string): Promise<Set<string>> {
    const log = await this.execGit([
      '--literal-pathspecs',
      'log',
      '--raw',
      '--no-abbrev',
      '--format=',
      '--follow',
      '-z',
      head,
      '--',
      file,
    ]);
    const revisions = new Set<string>();
    for (const record of log.split('\0')) {
      const entry = /^:\d+ \d+ [\da-f]+ ([\da-f]+) ([A-Z])/.exec(record);
      if (!entry) continue;
      if (entry[2] === 'D') break;
      revisions.add(entry[1]);
      if (entry[2] === 'A') break;
    }
    return revisions;
  }

  /**
   * Check if the workspace is a git repository
   */
  async isGitRepository(): Promise<boolean> {
    try {
      await this.execGit(['rev-parse', '--git-dir']);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get the current branch name
   */
  async getCurrentBranch(): Promise<string> {
    const output = await this.execGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    return output.trim();
  }

  /**
   * Get the main/default branch name (main or master)
   */
  async getMainBranch(): Promise<string> {
    const branches = await this.listLocalBranches();
    const branchNames = branches.map((b) => b.name);

    if (branchNames.includes('main')) return 'main';
    if (branchNames.includes('master')) return 'master';

    return branchNames[0] || 'main';
  }

  /**
   * List all local branches with their last commit dates
   */
  async listLocalBranches(): Promise<BranchInfo[]> {
    try {
      const output = await this.execGit([
        'for-each-ref',
        '--format=%(refname:short) %(committerdate:unix)',
        'refs/heads/',
      ]);

      if (!output.trim()) {
        return [];
      }

      return output
        .trim()
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => {
          const parts = line.trim().split(' ');
          const timestamp = parseInt(parts[parts.length - 1], 10);
          const name = parts.slice(0, -1).join(' ');

          return {
            name,
            lastCommitDate: new Date(timestamp * 1000),
            isRemote: false,
          };
        });
    } catch (error) {
      console.error('[GitBranchService] Error listing branches:', error);
      return [];
    }
  }

  /**
   * Filter branches by age (only include branches with commits within the last N days)
   */
  async listRecentBranches(daysAgo: number): Promise<BranchInfo[]> {
    const cutoffDate = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    const branches = await this.listLocalBranches();

    return branches.filter((branch) => branch.lastCommitDate.getTime() > cutoffDate.getTime());
  }

  /**
   * Read a file from a specific branch without checking it out
   * @returns File content or null if file doesn't exist on that branch
   */
  async readFileFromBranch(branch: string, filePath: string): Promise<string | null> {
    try {
      const normalizedPath = filePath.replace(/\\/g, '/');
      const output = await this.execGit(['show', `${branch}:${normalizedPath}`]);
      return output;
    } catch {
      return null;
    }
  }

  /**
   * List files in a directory on a specific branch
   * @returns Array of file names (not full paths)
   */
  async listFilesInPath(branch: string, dirPath: string): Promise<string[]> {
    try {
      let normalizedPath = dirPath.replace(/\\/g, '/');
      if (!normalizedPath.endsWith('/')) {
        normalizedPath += '/';
      }

      const output = await this.execGit(['ls-tree', '--name-only', branch, normalizedPath]);

      if (!output.trim()) {
        return [];
      }

      return output
        .trim()
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => {
          const parts = line.split('/');
          return parts[parts.length - 1];
        });
    } catch {
      return [];
    }
  }

  /**
   * Check if a path exists on a specific branch
   */
  async pathExistsOnBranch(branch: string, filePath: string): Promise<boolean> {
    try {
      const normalizedPath = filePath.replace(/\\/g, '/');
      await this.execGit(['cat-file', '-e', `${branch}:${normalizedPath}`]);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get the last commit date for a specific branch
   */
  async getBranchLastCommitDate(branch: string): Promise<Date> {
    const output = await this.execGit(['log', '-1', `--format=%ct`, branch]);
    return new Date(parseInt(output.trim(), 10) * 1000);
  }

  /**
   * Get a map of branch names to their last commit dates
   */
  async getBranchLastModifiedMap(): Promise<Map<string, Date>> {
    const branches = await this.listLocalBranches();
    const map = new Map<string, Date>();

    for (const branch of branches) {
      map.set(branch.name, branch.lastCommitDate);
    }

    return map;
  }

  /**
   * Get the last modified time of a file on a specific branch
   */
  async getFileLastModified(branch: string, filePath: string): Promise<Date | null> {
    try {
      const normalizedPath = filePath.replace(/\\/g, '/');
      const output = await this.execGit([
        'log',
        '-1',
        '--format=%ct',
        branch,
        '--',
        normalizedPath,
      ]);

      const timestamp = output.trim();
      if (!timestamp) {
        return null;
      }

      return new Date(parseInt(timestamp, 10) * 1000);
    } catch {
      return null;
    }
  }

  /**
   * Get modification timestamps for all files in a directory on a branch in one git call.
   * Returns Map<filename, Date> (just filenames, not full paths).
   * Much more efficient than individual getFileLastModified calls.
   */
  async getFileModifiedMap(branch: string, dirPath: string): Promise<Map<string, Date>> {
    const result = new Map<string, Date>();

    try {
      let normalizedPath = dirPath.replace(/\\/g, '/');
      if (!normalizedPath.endsWith('/')) {
        normalizedPath += '/';
      }

      const output = await this.execGit([
        'log',
        '--pretty=format:%ct%x00',
        '--name-only',
        '-z',
        branch,
        '--',
        normalizedPath,
      ]);

      // Parse null-delimited output:
      // Format: timestamp\0 file1\0 file2\0 ... timestamp\0 file1\0 ...
      const parts = output.split('\0').filter(Boolean);
      let i = 0;

      while (i < parts.length) {
        const timestampStr = parts[i]?.trim();
        if (timestampStr && /^\d+$/.test(timestampStr)) {
          const date = new Date(Number(timestampStr) * 1000);
          i++;

          while (i < parts.length && parts[i] && !/^\d+$/.test(parts[i]?.trim() || '')) {
            const file = parts[i]?.trim();
            if (file) {
              // Extract just the filename from the full path
              const filename = file.split('/').pop()!;
              // First occurrence = most recent (git log is newest-first)
              if (!result.has(filename)) {
                result.set(filename, date);
              }
            }
            i++;
          }
        } else {
          i++;
        }
      }
    } catch {
      // Return empty map on failure
    }

    return result;
  }

  /**
   * Execute a git command asynchronously
   * @throws Error if command fails
   */
  private async execGit(args: string[]): Promise<string> {
    const { stdout } = await execFileAsync('git', args, {
      cwd: this.workspaceRoot,
      encoding: 'utf-8',
      timeout: 10000,
    });
    return stdout;
  }
}
