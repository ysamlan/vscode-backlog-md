import type { ProjectFormat } from './projectFormat';
import { childrenOf, projectPath, resolveProject } from './workspaceProjects';
import * as vscode from 'vscode';

export interface BacklogRoot {
  projectRoot?: string;
  selector?: string;
  backlogPath: string;
  backlogDir: string;
  configPath?: string;
  workspaceFolder: vscode.WorkspaceFolder;
  label: string;
}

const CHILD_KEY = 'backlog.selectedChild';
const PERSISTENCE_KEY = 'backlog.activeBacklogPath';

/**
 * Manages multiple backlog roots across workspace folders.
 * Discovers backlogs, handles active selection with persistence,
 * and emits events when the active root changes.
 */
export class BacklogWorkspaceManager implements vscode.Disposable {
  private problems: string[] = [];
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeRoots = this.changed.event;
  getProblems() {
    return this.problems.slice();
  }
  private roots: BacklogRoot[] = [];
  private activeRoot: BacklogRoot | undefined;
  private disposables: vscode.Disposable[] = [];

  private readonly _onDidChangeActiveRoot = new vscode.EventEmitter<BacklogRoot | undefined>();
  readonly onDidChangeActiveRoot = this._onDidChangeActiveRoot.event;

  constructor(private workspaceState: vscode.Memento) {}

  private choices = new Map<string, ProjectFormat>();
  rememberFormat(format: ProjectFormat) {
    this.choices.set(format.backlogPath, format);
    void this.reconcile();
  }
  sessionChoice(root: BacklogRoot) {
    return this.choices.get(root.backlogPath)?.sessionChoice;
  }

  /** Scan all workspace folders for backlog/ subdirectories. */
  discover(): BacklogRoot[] {
    const folders = vscode.workspace.workspaceFolders;
    this.roots = [];
    this.problems = [];
    if (!folders) return this.roots;

    for (const folder of folders) {
      let resolution;
      try {
        resolution = resolveProject(folder.uri.fsPath);
      } catch (error) {
        this.problems.push(folder.name + ' — ' + String(error));
        continue;
      }
      if (resolution.backlogPath) {
        const root: BacklogRoot = {
          selector: '.',
          projectRoot: folder.uri.fsPath,
          backlogPath: resolution.backlogPath,
          backlogDir: resolution.backlogDir!,
          configPath: resolution.configPath ?? undefined,
          workspaceFolder: folder,
          label: folder.name,
        };
        const children = vscode.workspace.isTrusted
          ? childrenOf(root, this.problems, this.choices)
          : [];
        if (children.length) root.label = folder.name + ' (.)';
        for (const item of [root, ...children])
          if (!this.roots.some((r) => r.backlogPath === item.backlogPath)) this.roots.push(item);
      }
    }
    return this.roots;
  }

  /** Discover roots and restore or auto-select the active root. */
  initialize(): BacklogRoot | undefined {
    this.discover();

    // Restore persisted selection
    const persistedPath = this.workspaceState.get<string>(PERSISTENCE_KEY);
    if (persistedPath) {
      const match = this.roots.find((r) => r.backlogPath === persistedPath);
      if (match) {
        this.activeRoot = match;
        return this.activeRoot;
      }
    }

    if (this.workspaceState.get<string>(CHILD_KEY)) {
      this.activeRoot = undefined;
      this.warnUnavailable();
      return;
    }
    // Fallback: auto-select first
    this.activeRoot = this.roots[0];
    if (this.activeRoot) {
      this.workspaceState.update(PERSISTENCE_KEY, this.activeRoot.backlogPath);
    }
    return this.activeRoot;
  }

  private warnUnavailable() {
    void vscode.window.showWarningMessage(
      'The selected Backlog project is unavailable. Select a backlog to continue.'
    );
  }

  /** Configuration changes can remove a child while its picker or an edit
   * is still open. Do not silently substitute a sibling with the same ID. */
  async reconcile(
    foldersChanged = false,
    beforeSwitch?: () => Promise<void>,
    trustChanged = false
  ) {
    const active = this.activeRoot;
    const old = this.roots;
    this.discover();
    const match = this.roots.find(
      (r) => r.backlogPath === active?.backlogPath && projectPath(r) === projectPath(active)
    );
    if (
      active &&
      beforeSwitch &&
      (!match || active.configPath !== match.configPath || trustChanged)
    ) {
      const snapshot = this.roots;
      try {
        await beforeSwitch();
      } catch (error) {
        void vscode.window.showErrorMessage(String(error));
        return;
      }
      if (this.activeRoot !== active || snapshot !== this.roots) return;
    }
    if (active && !match) {
      if (foldersChanged && active.selector === '.') this.setActiveRoot(this.roots[0]);
      else {
        this.activeRoot = undefined;
        this._onDidChangeActiveRoot.fire(undefined);
        this.warnUnavailable();
      }
    } else if (match && active) {
      if (trustChanged || active.configPath !== match.configPath) this.setActiveRoot(match);
      else {
        Object.assign(active, match);
        this.roots[this.roots.indexOf(match)] = active;
      }
    } else if (!active) {
      const child = this.workspaceState.get<string>(CHILD_KEY);
      const restored = this.roots.find((r) => r.backlogPath === child);
      if (restored) this.setActiveRoot(restored);
      else if (!child && !old.length && this.roots.length) this.setActiveRoot(this.roots[0]);
    }
    this.changed.fire();
  }

  startWatching(beforeSwitch?: () => Promise<void>): void {
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.reconcile(true, beforeSwitch))
    );
    if (vscode.workspace.onDidGrantWorkspaceTrust)
      this.disposables.push(
        vscode.workspace.onDidGrantWorkspaceTrust(() => this.reconcile(false, beforeSwitch, true))
      );
    const watcher = vscode.workspace.createFileSystemWatcher(
      '**/{backlog.config.yml,config.yml,config.yaml}'
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.reconcile(false, beforeSwitch), 150);
    };
    watcher.onDidCreate(refresh);
    watcher.onDidChange(refresh);
    watcher.onDidDelete(refresh);
    this.disposables.push(watcher, { dispose: () => clearTimeout(timer) });
  }

  /** Show Quick Pick to select active backlog when multiple exist. */
  async selectBacklog(beforeSwitch?: () => Promise<void>): Promise<BacklogRoot | undefined> {
    if (this.roots.length === 0) return undefined;
    if (this.problems.length)
      void vscode.window.showWarningMessage(
        'Unavailable Backlog projects\n' + this.problems.join('\n')
      );
    if (this.roots.length === 1) {
      const only = this.roots[0];
      if (!this.activeRoot) {
        await this.reconcile();
        const selected = this.roots.find(
          (r) => r.backlogPath === only.backlogPath && projectPath(r) === projectPath(only)
        );
        if (selected) this.setActiveRoot(selected);
      }
      return this.activeRoot;
    }

    const items = this.roots.map((root) => ({
      label: root.label,
      description: root.backlogPath,
      root,
    }));

    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select active backlog',
    });
    if (!picked) return this.activeRoot;

    if (picked.root === this.activeRoot) return this.activeRoot;
    const previous = this.activeRoot;
    await beforeSwitch?.();
    if (this.activeRoot !== previous) return this.activeRoot;
    // A whole directory can be replaced without a config watcher event.
    // Resolve aliases again before the next parser pins its physical root.
    await this.reconcile();
    if (this.activeRoot !== previous) return this.activeRoot;
    const selected = this.roots.find(
      (r) =>
        r.backlogPath === picked.root.backlogPath &&
        r.projectRoot === picked.root.projectRoot &&
        r.selector === picked.root.selector
    );
    if (!selected) {
      void vscode.window.showWarningMessage(
        'This Backlog project changed while selecting it. Select it again.'
      );
      return this.activeRoot;
    }
    if (selected !== this.activeRoot) this.setActiveRoot(selected);
    return selected;
  }

  /** Set the active root, persist, and fire event. */
  setActiveRoot(root: BacklogRoot | undefined): void {
    this.activeRoot = root;
    this.workspaceState.update(
      CHILD_KEY,
      root?.selector && root.selector !== '.' ? root.backlogPath : undefined
    );
    this.workspaceState.update(PERSISTENCE_KEY, root?.backlogPath);
    this._onDidChangeActiveRoot.fire(root);
  }

  /** Add a newly-initialized backlog root and make it active. */
  addRoot(root: BacklogRoot): void {
    root.projectRoot ??= root.workspaceFolder.uri.fsPath;
    root.selector ??= '.';
    // Avoid duplicates
    if (!this.roots.find((r) => r.backlogPath === root.backlogPath)) {
      this.roots.push(root);
    }
    this.setActiveRoot(root);
  }

  getActiveRoot(): BacklogRoot | undefined {
    return this.activeRoot;
  }

  /** Only this workspace tree owns scoped record IDs. Recheck the configured
   * paths at use time, before a pending config event can redirect a link. */
  linkRoots(): BacklogRoot[] {
    const active = this.activeRoot;
    if (!active) return [];
    const folder = active.workspaceFolder.uri.fsPath;
    const root = this.roots.find(
      (r) => r.workspaceFolder.uri.fsPath === folder && r.selector === '.'
    );
    if (!root) return [];
    try {
      const resolved = resolveProject(folder);
      if (
        resolved.backlogPath !== root.backlogPath ||
        (resolved.configPath ?? undefined) !== root.configPath
      )
        return [];
      const current = vscode.workspace.isTrusted
        ? [root, ...childrenOf(root, [], this.choices)]
        : [root];
      return current.filter((r) =>
        this.roots.some(
          (old) =>
            old.backlogPath === r.backlogPath &&
            old.configPath === r.configPath &&
            old.selector === r.selector &&
            old.workspaceFolder.uri.fsPath === folder
        )
      );
    } catch {
      return [];
    }
  }

  getRoots(): BacklogRoot[] {
    return this.roots;
  }

  dispose(): void {
    this.changed.dispose();
    this._onDidChangeActiveRoot.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
  }
}
