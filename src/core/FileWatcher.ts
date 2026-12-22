import * as vscode from 'vscode';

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

  constructor(backlogPath: string, projectRoot: string) {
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

  dispose() {
    for (const watcher of this.watchers) watcher.dispose();
    this._onDidChange.dispose();
  }
}
