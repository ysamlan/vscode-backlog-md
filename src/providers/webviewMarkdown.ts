import * as vscode from 'vscode';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseMarkdown } from '../core/parseMarkdown';

/**
 * Upstream Backlog.md stores pasted images in `backlog/assets/` and writes them as
 * `assets/name.png`; its web UI treats `assets/…`, `./assets/…` and `/assets/…` alike.
 */
const UPSTREAM_ASSET_PATH = /^(?:\.?\/)?(assets\/.*)$/;

/**
 * Resource roots for webviews that render Markdown images: the extension itself plus
 * every open workspace folder. Pass these when the panel or view is created. Never set
 * them while rendering: VS Code reloads a webview whenever its options change.
 */
export function getWebviewResourceRoots(extensionUri: vscode.Uri): vscode.Uri[] {
  return [extensionUri, ...(vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri)];
}

function directoryUrl(dirPath: string): URL {
  return pathToFileURL(dirPath.endsWith(path.sep) ? dirPath : dirPath + path.sep);
}

function resolveLocalImageUrl(source: string, sourceFilePath: string, backlogRoot?: string): URL {
  const asset = backlogRoot ? UPSTREAM_ASSET_PATH.exec(source) : null;
  if (asset && backlogRoot) return new URL(asset[1], directoryUrl(backlogRoot));
  if (source.startsWith('/')) {
    // Like GitHub and VS Code's Markdown preview: `/path` is relative to the repo root.
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(sourceFilePath));
    if (folder) return new URL(source.slice(1), directoryUrl(folder.uri.fsPath));
  }
  return new URL(source, pathToFileURL(sourceFilePath));
}

export function createMarkdownRenderer(
  webview: vscode.Webview,
  sourceFilePath: string,
  backlogRoot?: string
): (markdown: string) => Promise<string> {
  return (markdown) =>
    parseMarkdown(markdown, (source) => {
      if (source.startsWith('//')) return `https:${source}`;
      const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(source)?.[0].toLowerCase();
      if (scheme && scheme !== 'file:') return source;
      let imageUrl: URL;
      let filePath: string;
      try {
        imageUrl = resolveLocalImageUrl(source, sourceFilePath, backlogRoot);
        filePath = fileURLToPath(imageUrl);
      } catch (error) {
        if (!(error instanceof TypeError || error instanceof URIError)) throw error;
        console.warn(`[Backlog.md] Invalid Markdown image path: ${source}`, error);
        return source;
      }
      const uri = vscode.Uri.file(filePath);
      return webview.asWebviewUri(uri).toString() + imageUrl.search + imageUrl.hash;
    });
}
