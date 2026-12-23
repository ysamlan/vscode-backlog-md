import * as vscode from 'vscode';
import { isAbsolute, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { RecordDirectoryWatchers } from '../core/RecordDirectoryWatchers';
import { readRecord } from '../core/contentRecords';
import { localPath } from '../core/storagePaths';
import { isDeepStrictEqual } from 'node:util';
import { relatedRecords } from '../core/recordBacklinks';
import type { RelatedRecord } from '../core/recordLinkTypes';
import { recordCatalog, type RecordCatalog } from '../core/recordLinks';
import type { BacklogRoot } from '../core/BacklogWorkspaceManager';
import { openRecord } from './openRecord';
import { BacklogParser } from '../core/BacklogParser';
import { openWorkspaceFile, isValidLinkString } from '../core/openWorkspaceFile';
import { createMarkdownRenderer, getWebviewResourceRoots } from './webviewMarkdown';

/**
 * Provides a webview panel for displaying read-only document and decision details.
 *
 * Follows the TaskDetailProvider pattern:
 * - Static panel instance (reused for sequential opens)
 * - Loads compiled Svelte bundle (content-detail.js)
 * - Data sent via postMessage
 * - Revalidate record links before opening a source
 */
export class ContentDetailProvider {
  private static currentPanel: vscode.WebviewPanel | undefined;
  private request = 0;
  private decisionId?: string;
  private selected?: {
    kind: 'doc' | 'decision';
    file: string;
    id: string;
    selector: string;
    rows: RelatedRecord[];
    version: number;
  };
  private watcher?: vscode.FileSystemWatcher;
  private readonly directories =
    process.platform === 'linux' ? new RecordDirectoryWatchers(() => this.refresh()) : undefined;
  private watchedPaths: string[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private lastMessage?: object;
  private refreshQueued = false;
  private static currentEntityFilePath: string | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private parser: BacklogParser | undefined,
    private readonly roots?: () => BacklogRoot[]
  ) {}

  setParser(parser: BacklogParser | undefined): void {
    if (this.parser !== parser) {
      this.request++;
      ContentDetailProvider.currentPanel?.dispose();
    }
    this.parser = parser;
  }

  /**
   * Open or update the panel to show a document
   */
  async openDocument(docId: string, expected?: string): Promise<void> {
    if (!this.parser) {
      vscode.window.showErrorMessage('No backlog folder found');
      return;
    }

    const request = ++this.request;
    const doc = await this.parser.getDocument(docId).catch((error: unknown) => {
      if (request === this.request) vscode.window.showErrorMessage(String(error));
      return null;
    });
    if (request !== this.request) return;
    if (expected && doc?.filePath !== expected) {
      ContentDetailProvider.currentPanel?.dispose();
      return;
    }
    if (!doc) {
      if (doc === undefined) vscode.window.showErrorMessage(`Document ${docId} not found`);
      return this.reloadSelected();
    }

    this.decisionId = undefined;
    const panel = this.ensurePanel(`${doc.id || doc.path}: ${doc.title}`, !!expected);
    ContentDetailProvider.currentEntityFilePath = doc.filePath;

    const parseMarkdown = createMarkdownRenderer(
      panel.webview,
      doc.filePath,
      this.parser.getBacklogPath()
    );
    const contentHtml = doc.content ? await parseMarkdown(doc.content) : '';
    if (request !== this.request || ContentDetailProvider.currentPanel !== panel) return;
    await this.publish(panel, request, 'doc', doc.id, doc.id || './' + doc.path, doc.filePath, {
      type: 'documentData',
      document: doc,
      contentHtml,
    });
  }

  /**
   * Open or update the panel to show a decision
   */
  async openDecision(decisionId: string, expected?: string): Promise<void> {
    if (!this.parser) {
      vscode.window.showErrorMessage('No backlog folder found');
      return;
    }

    const request = ++this.request;
    const decision = await this.parser.getDecision(decisionId).catch((error: unknown) => {
      if (request === this.request) vscode.window.showErrorMessage(String(error));
      return null;
    });
    if (request !== this.request) return;
    if (expected && decision?.filePath !== expected) {
      ContentDetailProvider.currentPanel?.dispose();
      return;
    }
    if (!decision) {
      if (decision === undefined)
        vscode.window.showErrorMessage(`Decision ${decisionId} not found`);
      return this.reloadSelected();
    }

    const links =
      decision.modern && !this.roots
        ? await this.parser.getDecisionLinks(decision.id).catch(() => ({}))
        : {};
    if (request !== this.request) return;
    this.decisionId = decision.id;
    const panel = this.ensurePanel(`${decision.id}: ${decision.title}`, !!expected);
    ContentDetailProvider.currentEntityFilePath = decision.filePath;

    // Render each section to HTML
    const parseMarkdown = createMarkdownRenderer(
      panel.webview,
      decision.filePath,
      this.parser.getBacklogPath()
    );
    const sections: Record<string, string> = {};
    if (decision.context) sections.context = await parseMarkdown(decision.context);
    if (decision.decision) sections.decision = await parseMarkdown(decision.decision);
    if (decision.consequences) sections.consequences = await parseMarkdown(decision.consequences);
    if (decision.alternatives) sections.alternatives = await parseMarkdown(decision.alternatives);

    if (request !== this.request || ContentDetailProvider.currentPanel !== panel) return;
    await this.publish(panel, request, 'decision', decision.id, decision.id, decision.filePath, {
      type: 'decisionData',
      decision,
      sections,
      links,
    });
  }

  private async reloadSelected(): Promise<void> {
    const current = this.selected;
    if (!current) return;
    if (current.kind === 'doc') await this.openDocument(current.selector, current.file);
    else await this.openDecision(current.id, current.file);
  }

  /** Refresh in place, even while another editor has focus. */
  refresh() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.selected?.version !== this.request) {
        this.refreshQueued = !!ContentDetailProvider.currentPanel;
        return;
      }
      void this.reloadSelected();
    }, 300);
  }

  private watch(paths: string[]) {
    this.watchedPaths = paths;
    if (!paths.length) {
      this.watcher?.dispose();
      this.watcher = undefined;
      return;
    }
    if (this.watcher) return;
    // All configured projects are inside the workspace. Subscribe to its
    // existing event stream so an immediate edit doesn't have to wait for
    // a new recursive watcher to start in each child directory.
    this.watcher = vscode.workspace.createFileSystemWatcher('**/*.{md,mD,Md,MD}');
    const refresh = (uri: vscode.Uri) => {
      if (uri.scheme !== 'file') return;
      if (
        this.watchedPaths.some((dir) => {
          const rel = relative(dir, uri.fsPath);
          return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep);
        })
      )
        this.refresh();
    };
    this.watcher.onDidChange(refresh);
    this.watcher.onDidCreate(refresh);
    this.watcher.onDidDelete(refresh);
  }

  private async publish(
    panel: vscode.WebviewPanel,
    version: number,
    kind: 'doc' | 'decision',
    id: string,
    selector: string,
    file: string,
    message: object
  ) {
    const parser = this.parser;
    if (!parser) return;
    const catalog =
      this.roots && parser.format.resolve() === '2.x'
        ? recordCatalog(parser, this.roots())
        : undefined;
    this.directories?.sync(catalog?.projects ?? []);
    this.watch(catalog?.projects.map((p) => p.backlog) ?? []);
    const rows = catalog ? await relatedRecords(parser, catalog, file, id).catch(() => []) : [];
    if (version !== this.request || panel !== ContentDetailProvider.currentPanel) return;
    this.selected = catalog ? { kind, id, file, selector, rows, version } : undefined;
    this.lastMessage = catalog ? { ...message, related: { version, rows } } : message;
    void panel.webview.postMessage(this.lastMessage);
    if (this.refreshQueued) {
      this.refreshQueued = false;
      this.refresh();
    }
  }

  private async follow(version: unknown, index: unknown) {
    const selected = this.selected;
    const parser = this.parser;
    if (
      !selected ||
      !parser ||
      !this.roots ||
      version !== selected.version ||
      version !== this.request ||
      typeof index !== 'number' ||
      !Number.isSafeInteger(index)
    )
      return;
    const shown = selected.rows[index];
    if (!shown || parser.format.resolve() !== '2.x') return;
    try {
      const catalog = recordCatalog(parser, this.roots());
      const fresh = await relatedRecords(parser, catalog, selected.file, selected.id);
      if (version !== this.request) return;
      if (
        !fresh.some((row) => isDeepStrictEqual(row, shown)) ||
        !isDeepStrictEqual(catalog.projects, recordCatalog(parser, this.roots()).projects)
      )
        throw new Error('Changed record');
      await this.navigate(shown, catalog, version);
    } catch {
      void vscode.window.showWarningMessage('This link changed. Check the refreshed records.');
      this.refresh();
    }
  }

  private async navigate(row: RelatedRecord, catalog: RecordCatalog, version: number) {
    if (row.kind === 'task') {
      const task =
        row.project === catalog.current ? await this.parser?.getVisibleTask(row.id) : undefined;
      if (version !== this.request) return;
      // A local backlink belongs to the checkout we indexed. A board
      // showing another branch's content cannot stand in for that file.
      if (
        !task ||
        task.filePath !== row.file ||
        task.fileRevision !== row.revision ||
        task.fieldSources?.content
      ) {
        const project = catalog.projects.find((p) => p.key === row.project);
        if (
          !project ||
          !localPath(project.root, row.file) ||
          createHash('sha256').update(readRecord(row.file)).digest('hex') !== row.revision
        )
          throw new Error('Changed file');
        await openRecord(
          { file: row.file, project: row.project, fragment: row.line ? 'L' + row.line : undefined },
          catalog
        );
        return;
      }
      await vscode.commands.executeCommand(
        'backlog.openTaskDetail',
        { taskId: row.id, filePath: row.file },
        { questionIndex: row.questionIndex, expectedRevision: row.revision }
      );
      return;
    }
    const target = catalog.entries(row.project).find((r) => r.file === row.file);
    if (target && catalog.unique(target)) await openRecord(target, catalog);
  }

  /**
   * Ensure panel exists and return it. Creates if needed, reveals if existing.
   */
  private ensurePanel(title: string, background = false): vscode.WebviewPanel {
    const column = vscode.ViewColumn.One;

    if (ContentDetailProvider.currentPanel) {
      if (!background) ContentDetailProvider.currentPanel.reveal(column);
      ContentDetailProvider.currentPanel.title = title;
      return ContentDetailProvider.currentPanel;
    }

    const panel = vscode.window.createWebviewPanel('backlog.contentDetail', title, column, {
      enableScripts: true,
      localResourceRoots: getWebviewResourceRoots(this.extensionUri),
      retainContextWhenHidden: true,
    });

    ContentDetailProvider.currentPanel = panel;
    panel.webview.html = this.getHtmlContent(panel.webview);

    panel.webview.onDidReceiveMessage(async (message) => {
      if (ContentDetailProvider.currentPanel !== panel) return;
      if (message.type === 'contentReady') {
        if (this.lastMessage) void panel.webview.postMessage(this.lastMessage);
        return;
      }
      if (message.type === 'openRelated') {
        await this.follow(message.version, message.index);
        return;
      }
      if (
        message.type === 'openFile' &&
        message.filePath &&
        message.filePath === ContentDetailProvider.currentEntityFilePath
      ) {
        vscode.commands.executeCommand('vscode.open', vscode.Uri.file(message.filePath));
      } else if (
        message.type === 'openDecisionLink' &&
        !this.roots &&
        this.parser &&
        this.decisionId &&
        this.decisionId === message.decisionId
      ) {
        const request = this.request;
        const links = await this.parser.getDecisionLinks(this.decisionId).catch(() => undefined);
        if (request !== this.request || ContentDetailProvider.currentPanel !== panel) return;
        if (
          message.link === 'successor' &&
          links?.successor &&
          message.target === links.successor
        ) {
          await this.openDecision(links.successor);
        } else if (
          message.link === 'sourceTask' &&
          links?.sourceTask &&
          message.target === links.sourceTask
        ) {
          await vscode.commands.executeCommand('backlog.openTaskDetail', links.sourceTask);
        } else {
          vscode.window.showWarningMessage(
            'This decision link changed. Reopen the decision to refresh it.'
          );
        }
      } else if (message.type === 'openWorkspaceFile') {
        if (!isValidLinkString(message.relativePath)) return;
        const fragment = message.fragment ?? null;
        if (fragment !== null && !isValidLinkString(fragment)) return;
        await openWorkspaceFile(
          message.relativePath,
          fragment,
          ContentDetailProvider.currentEntityFilePath
        );
      }
    });

    panel.onDidDispose(() => {
      if (panel !== ContentDetailProvider.currentPanel) return;
      this.request++;
      this.selected = undefined;
      this.lastMessage = undefined;
      this.refreshQueued = false;
      this.directories?.sync([]);
      this.watch([]);
      clearTimeout(this.timer);
      ContentDetailProvider.currentPanel = undefined;
      ContentDetailProvider.currentEntityFilePath = undefined;
    });

    return panel;
  }

  /**
   * Get URI for a resource file
   */
  private getResourceUri(webview: vscode.Webview, ...pathSegments: string[]): vscode.Uri {
    return webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', ...pathSegments)
    );
  }

  /**
   * Generate HTML content for the webview
   */
  private getHtmlContent(webview: vscode.Webview): string {
    const styleUri = this.getResourceUri(webview, 'styles.css');
    const componentStyle = this.getResourceUri(webview, 'content-detail.css');
    const scriptUri = this.getResourceUri(webview, 'content-detail.js');

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource};">
    <link href="${styleUri}" rel="stylesheet">
    <link href="${componentStyle}" rel="stylesheet">
    <title>Content Detail</title>
</head>
<body class="content-detail-page">
    <div id="app"></div>
    <script type="module" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
