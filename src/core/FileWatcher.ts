import * as vscode from 'vscode';
import * as path from 'node:path';
import { GitBranchService } from './GitBranchService';
import type { BacklogConfig } from './types';

/**
 * Watches the backlog folder for file changes and notifies listeners
 */
export class FileWatcher implements vscode.Disposable {
  private watchers: vscode.FileSystemWatcher[];
  private _onDidChange = new vscode.EventEmitter<vscode.Uri>();

  /**
   * Event that fires when a task file changes
   */
  readonly onDidChange = this._onDidChange.event;

  private checkoutWatchers = new Map<string, vscode.FileSystemWatcher>();
  private generation = 0;
  private disposed = false;
  constructor(
    private backlogPath: string,
    projectRoot: string
  ) {
    const patterns = [
      new vscode.RelativePattern(backlogPath, '**/*.md'),
      new vscode.RelativePattern(backlogPath, 'config.{yml,yaml}'),
      new vscode.RelativePattern(projectRoot, 'backlog.config.yml'),
    ];
    this.watchers = patterns.map((pattern) => {
      const watcher = vscode.workspace.createFileSystemWatcher(pattern);
      const forward = (uri: vscode.Uri) => this._onDidChange.fire(uri);
      watcher.onDidChange(forward);
      watcher.onDidCreate(forward);
      watcher.onDidDelete(forward);
      return watcher;
    });
  }

  /** HEAD lives inside the worktree Git directory, while branch refs
   * and the worktree registry live in the common directory. Avoid watching
   * index or lock traffic. Reads must never trigger another refresh. */
  async watchCheckout(config?: BacklogConfig) {
    const generation = ++this.generation;
    const paths = new Map<string, vscode.RelativePattern>();
    const add = (dir: string, pattern: string) =>
      paths.set(dir + '\0' + pattern, new vscode.RelativePattern(dir, pattern));
    if (config && !config.filesystem_only) {
      const git = new GitBranchService(this.backlogPath);
      const gitPaths = await git.checkoutPaths();
      if (gitPaths) {
        add(path.dirname(gitPaths.head), 'HEAD');
        if (config.check_active_branches !== false) {
          add(gitPaths.common, '{packed-refs,refs/heads/**,worktrees/*/HEAD}');
          if (config.remote_operations !== false) add(gitPaths.common, 'refs/remotes/origin/**');
          for (const { directory } of await git.linkedBacklogs(config.active_branch_days, false)) {
            if (directory) add(directory, '{tasks,archive/tasks,completed}/*.md');
          }
        }
      }
    }
    if (this.disposed || generation !== this.generation) return;
    for (const [key, watcher] of this.checkoutWatchers)
      if (!paths.has(key)) {
        watcher.dispose();
        this.checkoutWatchers.delete(key);
      }
    for (const [key, pattern] of paths)
      if (!this.checkoutWatchers.has(key)) {
        const watcher = vscode.workspace.createFileSystemWatcher(pattern);
        this.checkoutWatchers.set(key, watcher);
        const forward = () => this._onDidChange.fire(vscode.Uri.file(this.backlogPath));
        watcher.onDidChange(forward);
        watcher.onDidCreate(forward);
        watcher.onDidDelete(forward);
      }
  }

  dispose() {
    this.disposed = true;
    for (const watcher of this.checkoutWatchers.values()) watcher.dispose();
    for (const watcher of this.watchers) watcher.dispose();
    this._onDidChange.dispose();
  }
}
