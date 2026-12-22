import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { createMarkdownRenderer, getWebviewResourceRoots } from '../../providers/webviewMarkdown';
import { workspace as mockWorkspace } from '../mocks/vscode';
import { ContentDetailProvider } from '../../providers/ContentDetailProvider';
import { BacklogParser } from '../../core/BacklogParser';

describe('webview Markdown images', () => {
  const extensionUri = vscode.Uri.file('/extension');
  let webview: vscode.Webview;

  beforeEach(() => {
    mockWorkspace.workspaceFolders = [
      { uri: vscode.Uri.file('/repo'), name: 'repo' },
      { uri: vscode.Uri.file('/other'), name: 'other' },
    ];
    webview = {
      html: '',
      cspSource: 'test-csp',
      options: { enableScripts: true },
      postMessage: vi.fn(),
      onDidReceiveMessage: vi.fn(),
      asWebviewUri: vi.fn((uri: vscode.Uri) => ({
        toString: () => `https://webview.test${encodeURI(uri.fsPath)}`,
      })),
    } as unknown as vscode.Webview;
  });

  afterEach(() => {
    mockWorkspace.workspaceFolders = undefined;
    ContentDetailProvider['currentPanel'] = undefined;
    vi.restoreAllMocks();
  });

  it('resolves the reported task-relative path without touching webview options', async () => {
    const render = createMarkdownRenderer(
      webview,
      '/repo/backlog/tasks/task-9.md',
      '/repo/backlog'
    );
    const html = await render('![Mockup](../assets/TASK-9-assistant-mockup.png)');
    expect(html).toContain(
      'src="https://webview.test/repo/backlog/assets/TASK-9-assistant-mockup.png"'
    );
    // Changing webview.options makes VS Code reload the webview, so rendering must never do it.
    expect(webview.options).toEqual({ enableScripts: true });
  });

  it('resolves upstream Backlog.md asset paths against the backlog root', async () => {
    for (const filePath of [
      '/repo/backlog/tasks/task-1.md',
      '/repo/backlog/docs/guides/doc-1.md',
      '/repo/backlog/archive/tasks/task-2.md',
    ]) {
      const render = createMarkdownRenderer(webview, filePath, '/repo/backlog');
      for (const src of ['assets/shot%201.png', './assets/shot%201.png', '/assets/shot%201.png']) {
        expect(await render(`![image](${src})`)).toContain(
          'src="https://webview.test/repo/backlog/assets/shot%201.png"'
        );
      }
    }
  });

  it('resolves other root-relative paths from the workspace folder holding the file', async () => {
    const render = createMarkdownRenderer(
      webview,
      '/other/backlog/tasks/task.md',
      '/other/backlog'
    );
    expect(await render('![image](/docs/arch.png)')).toContain(
      'src="https://webview.test/other/docs/arch.png"'
    );
  });

  it('falls back to the filesystem for root-relative paths outside any workspace folder', async () => {
    const render = createMarkdownRenderer(webview, '/elsewhere/backlog/tasks/task.md');
    expect(await render('![image](/docs/arch.png)')).toContain(
      'src="https://webview.test/docs/arch.png"'
    );
  });

  it('handles encoded filenames, file URIs, absolute paths and SVG fragments', async () => {
    const render = createMarkdownRenderer(webview, '/repo/backlog/tasks/task.md', '/repo/backlog');
    for (const src of [
      '../assets/a%20b.svg#diagram',
      'file:///repo/backlog/assets/a%20b.svg#diagram',
      '/backlog/assets/a%20b.svg#diagram',
    ]) {
      expect(await render(`![image](${src})`)).toContain(
        'src="https://webview.test/repo/backlog/assets/a%20b.svg#diagram"'
      );
    }
  });

  it('preserves remote and data images', async () => {
    const render = createMarkdownRenderer(webview, '/repo/backlog/tasks/task.md', '/repo/backlog');
    for (const src of ['https://example.com/image.png', 'data:image/png;base64,AAAA']) {
      expect(await render(`![image](${src})`)).toContain(`src="${src}"`);
    }
    expect(await render('![image](//example.com/image.png)')).toContain(
      'src="https://example.com/image.png"'
    );
    expect(webview.asWebviewUri).not.toHaveBeenCalled();
  });

  it('uses the new source directory when switching tasks', async () => {
    const first = createMarkdownRenderer(webview, '/repo/backlog/tasks/task.md');
    const second = createMarkdownRenderer(webview, '/other/backlog/drafts/draft.md');
    expect(await first('![image](../images/image.png)')).toContain(
      '/repo/backlog/images/image.png'
    );
    expect(await second('![image](../images/image.png)')).toContain(
      '/other/backlog/images/image.png'
    );
  });

  it('allows the extension and open workspace folders as resource roots', () => {
    expect(getWebviewResourceRoots(extensionUri)).toEqual([
      extensionUri,
      vscode.Uri.file('/repo'),
      vscode.Uri.file('/other'),
    ]);
  });

  it('does not grant filesystem access outside open workspaces', () => {
    mockWorkspace.workspaceFolders = undefined;
    expect(getWebviewResourceRoots(extensionUri)).toEqual([extensionUri]);
  });

  it('reports malformed image paths without breaking the remaining Markdown', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const render = createMarkdownRenderer(webview, '/repo/backlog/tasks/task.md');
    expect(await render('![image](bad%XX.png)\n\n**text**')).toContain('<strong>text</strong>');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Invalid Markdown image path'),
      expect.any(URIError)
    );
  });

  it('opens the requested path and drops a late document after a project switch', async () => {
    const parser = new BacklogParser('/repo/backlog');
    const doc = {
      id: '',
      kind: 'file' as const,
      title: 'Read me',
      path: 'web/README.md',
      tags: [],
      filePath: '/repo/backlog/docs/web/README.md',
      content: 'Notes',
    };
    const get = vi.spyOn(parser, 'getDocument').mockResolvedValue(doc);
    const panel = { webview, dispose: vi.fn(), reveal: vi.fn(), onDidDispose: vi.fn() };
    vi.mocked(vscode.window.createWebviewPanel).mockReturnValue(
      panel as unknown as vscode.WebviewPanel
    );
    const provider = new ContentDetailProvider(extensionUri, parser);
    await provider.openDocument('./web/README.md');
    expect(get).toHaveBeenCalledWith('./web/README.md');
    expect(webview.postMessage).toHaveBeenCalledWith(expect.objectContaining({ document: doc }));
    const pending = provider.openDocument('./web/README.md');
    provider.setParser(new BacklogParser('/other/backlog'));
    await pending;
    expect(webview.postMessage).toHaveBeenCalledTimes(1);
    expect(panel.dispose).toHaveBeenCalled();
  });

  it('listens immediately to workspace Markdown edits inside the current backlink scopes only', () => {
    const provider = new ContentDetailProvider(extensionUri, undefined);
    const refresh = vi.spyOn(provider, 'refresh').mockImplementation(() => {});
    const create = vi.mocked(vscode.workspace.createFileSystemWatcher);
    create.mockClear();
    provider['watch'](['/repo/backlog', '/repo/api/backlog']);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith('**/*.{md,mD,Md,MD}');
    const watcher = create.mock.results[0].value as vscode.FileSystemWatcher;
    const change = vi.mocked(watcher.onDidChange).mock.calls[0][0];
    change(vscode.Uri.file('/repo/api/backlog/tasks/task-1.md'));
    expect(refresh).toHaveBeenCalledTimes(1);
    change(vscode.Uri.file('/repo/api/backlog-copy/tasks/task-1.md'));
    change(vscode.Uri.file('/other/backlog/tasks/task-1.md'));
    expect(refresh).toHaveBeenCalledTimes(1);

    provider['watch'](['/repo/backlog']);
    change(vscode.Uri.file('/repo/api/backlog/tasks/task-1.md'));
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.mocked(watcher.onDidDelete).mock.calls[0][0](vscode.Uri.file('/repo/backlog/docs/note.MD'));
    vi.mocked(watcher.onDidCreate).mock.calls[0][0](vscode.Uri.file('/repo/backlog/docs/new.md'));
    expect(refresh).toHaveBeenCalledTimes(3);
    expect(create).toHaveBeenCalledTimes(1);
    provider['watch']([]);
    expect(watcher.dispose).toHaveBeenCalledOnce();
  });

  it('keeps the prior selection live after a failed jump and replays changes during a slow refresh', async () => {
    vi.useFakeTimers();
    try {
      const parser = new BacklogParser('/repo/backlog');
      vi.spyOn(parser.format, 'resolve').mockReturnValue('2.x');
      const doc = {
        id: 'doc-1',
        title: 'Original',
        filePath: '/repo/backlog/docs/file.md',
        content: '',
        tags: [],
      };
      const read = vi.spyOn(parser, 'getDocument').mockResolvedValue(doc);
      vi.mocked(vscode.window.createWebviewPanel).mockReturnValue({
        webview,
        reveal: vi.fn(),
        onDidDispose: vi.fn(),
      } as unknown as vscode.WebviewPanel);
      const provider = new ContentDetailProvider(extensionUri, parser, () => []);
      await provider.openDocument('doc-1');
      read.mockResolvedValueOnce(undefined);
      await provider.openDocument('doc-2');
      expect(provider['selected']?.version).toBe(provider['request']);
      expect(read).toHaveBeenLastCalledWith('doc-1');
      let resume!: (value: typeof doc) => void;
      read.mockReturnValueOnce(
        new Promise((resolve) => {
          resume = resolve;
        })
      );
      const pending = provider.openDocument('doc-1');
      provider.refresh();
      await vi.advanceTimersByTimeAsync(450);
      resume(doc);
      await pending;
      const count = read.mock.calls.length;
      await vi.advanceTimersByTimeAsync(450);
      expect(read).toHaveBeenCalledTimes(count + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('revalidates a decision successor and refuses a stale link', async () => {
    const parser = new BacklogParser('/repo/backlog');
    const decision = {
      id: 'decision-1',
      title: 'One',
      modern: true,
      filePath: '/repo/backlog/decisions/one.md',
    };
    const get = vi.spyOn(parser, 'getDecision').mockResolvedValue(decision);
    const links = vi
      .spyOn(parser, 'getDecisionLinks')
      .mockResolvedValue({ successor: 'decision-2' });
    vi.mocked(vscode.window.createWebviewPanel).mockReturnValue({
      webview,
      reveal: vi.fn(),
      onDidDispose: vi.fn(),
    } as unknown as vscode.WebviewPanel);
    const provider = new ContentDetailProvider(extensionUri, parser);
    await provider.openDecision('decision-1');
    const receive = vi.mocked(webview.onDidReceiveMessage).mock.calls[0][0];
    const message = {
      type: 'openDecisionLink',
      decisionId: 'decision-1',
      link: 'successor',
      target: 'decision-2',
    };
    links.mockResolvedValueOnce({});
    await receive(message);
    expect(get).toHaveBeenCalledTimes(1);
    await receive(message);
    expect(get).toHaveBeenLastCalledWith('decision-2');
  });

  it('resolves images in documents and every decision section', async () => {
    const parser = new BacklogParser('/repo/backlog');
    const image = '![Diagram](../assets/diagram.png)';
    vi.spyOn(parser, 'getDocument').mockResolvedValue({
      id: 'doc-1',
      title: 'Document',
      tags: [],
      content: image,
      filePath: '/repo/backlog/docs/doc-1.md',
    });
    vi.spyOn(parser, 'getDecision').mockResolvedValue({
      id: 'decision-1',
      title: 'Decision',
      status: 'accepted',
      context: image,
      decision: image,
      consequences: image,
      alternatives: image,
      filePath: '/repo/backlog/decisions/decision-1.md',
    });
    vi.mocked(vscode.window.createWebviewPanel).mockReturnValue({
      webview,
      reveal: vi.fn(),
      onDidDispose: vi.fn(),
    } as unknown as vscode.WebviewPanel);
    const provider = new ContentDetailProvider(extensionUri, parser);
    await provider.openDocument('doc-1');
    await provider.openDecision('decision-1');
    const expectedImage = expect.stringContaining(
      'src="https://webview.test/repo/backlog/assets/diagram.png"'
    );
    expect(webview.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'documentData',
        contentHtml: expectedImage,
      })
    );
    expect(webview.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'decisionData',
        sections: {
          context: expectedImage,
          decision: expectedImage,
          consequences: expectedImage,
          alternatives: expectedImage,
        },
      })
    );
    expect(webview.html).toContain('img-src test-csp https: data:;');
    expect(webview.html).toContain("default-src 'none';");
    expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
      'backlog.contentDetail',
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        localResourceRoots: [extensionUri, vscode.Uri.file('/repo'), vscode.Uri.file('/other')],
      })
    );
    expect(webview.options).toEqual({ enableScripts: true });
  });
});
