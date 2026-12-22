import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { BacklogCli } from '../../core/BacklogCli';
import { BacklogParser } from '../../core/BacklogParser';
import { setupAgentIntegration } from '../../core/agentSetup';

describe('explicit agent setup', () => {
  let root: string;
  let parser: BacklogParser;
  let current: BacklogParser | undefined;
  const run = () => setupAgentIntegration(root, parser, () => current === parser);
  const approve = () =>
    vi
      .mocked(vscode.window.showWarningMessage)
      .mockImplementationOnce(
        async (message, ...items: unknown[]) => items.at(-1) as vscode.MessageItem
      );
  const cli = () => {
    const folder = join(root, 'node_modules', 'backlog.md');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      join(folder, 'package.json'),
      JSON.stringify({ name: 'backlog.md', version: '2.0.5' })
    );
    fs.writeFileSync(join(folder, 'cli.js'), 'throw new Error("do not run during discovery")');
  };
  beforeEach(() => {
    root = fs.mkdtempSync(join(os.tmpdir(), 'setup with spaces-'));
    fs.mkdirSync(join(root, 'backlog'));
    parser = new BacklogParser(join(root, 'backlog'), undefined, root);
    current = parser;
    vi.spyOn(BacklogCli, 'isAvailable').mockResolvedValue({ available: false });
    vi.mocked(vscode.window.createTerminal).mockReturnValue({
      show: vi.fn(),
    } as unknown as vscode.Terminal);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });
  it('prefers the project install and explains the upgrade without running anything on cancel', async () => {
    cli();
    await run();
    expect(BacklogCli.isAvailable).not.toHaveBeenCalled();
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
      expect.stringContaining('2.0.5'),
      expect.objectContaining({ modal: true, detail: expect.stringContaining(root) }),
      'Upgrade and Set Up'
    );
    expect(vscode.window.createTerminal).not.toHaveBeenCalled();
  });
  it('starts only the approved CLI in the selected root using argument boundaries', async () => {
    cli();
    approve();
    await run();
    expect(vscode.window.createTerminal).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: root,
        env: expect.objectContaining({ BACKLOG_CWD: root }),
        shellArgs: [join(root, 'node_modules', 'backlog.md', 'cli.js'), 'init'],
      })
    );
  });
  it('keeps an approved 2.x setup filesystem-only', async () => {
    cli();
    fs.writeFileSync(
      join(root, 'backlog', 'config.yml'),
      'backlog_data_version: v2.0.2\nfilesystem_only: true\n'
    );
    approve();
    await run();
    expect(vscode.window.createTerminal).toHaveBeenCalledWith(
      expect.objectContaining({
        shellArgs: [join(root, 'node_modules', 'backlog.md', 'cli.js'), 'init', '--no-git'],
      })
    );
  });
  it('blocks a 2.x CLI when only the extension recognizes a camel-case root binding', async () => {
    cli();
    fs.writeFileSync(join(root, 'backlog.config.yml'), 'projectName: Old\nbacklog_data_version: 2');
    fs.writeFileSync(join(root, 'backlog', 'config.yml'), 'project_name: Legacy');
    await expect(run()).rejects.toThrow(/project_name/);
    expect(vscode.window.createTerminal).not.toHaveBeenCalled();
  });
  it('still warns about conversion when a session choice masks missing version data', async () => {
    cli();
    fs.writeFileSync(join(root, 'backlog', 'config.yml'), 'projects: [./apps/client]');
    parser.format.choose('2.x');
    expect(parser.format.resolve()).toBe('2.x');
    await run();
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ detail: expect.stringContaining('convert project categories') }),
      'Upgrade and Set Up'
    );
  });
  it('rechecks the effective marker after confirmation even with a marked secondary config', async () => {
    cli();
    fs.writeFileSync(join(root, 'backlog', 'config.yml'), 'backlog_data_version: 2');
    vi.mocked(vscode.window.showWarningMessage).mockImplementationOnce(async () => {
      fs.writeFileSync(join(root, 'backlog.config.yml'), 'project_name: Override');
      return 'Set Up' as never;
    });
    await run();
    expect(vscode.window.createTerminal).not.toHaveBeenCalled();
  });
  it('does not run a 1.x CLI on 2.x data or guess when the version is missing', async () => {
    fs.writeFileSync(join(root, 'backlog', 'config.yml'), 'backlog_data_version: 2');
    for (const version of ['1.57.4', undefined, '3.0.0']) {
      vi.mocked(BacklogCli.isAvailable).mockResolvedValue({
        available: true,
        path: '/bin/backlog',
        version,
      });
      await run();
    }
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    expect(vscode.window.createTerminal).not.toHaveBeenCalled();
  });
  it('leaves legacy setup available', async () => {
    vi.mocked(BacklogCli.isAvailable).mockResolvedValue({
      available: true,
      path: '/bin/backlog',
      version: 'v1.57.4',
    });
    approve();
    await run();
    expect(vscode.window.createTerminal).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: root,
        env: { BACKLOG_CWD: root },
        shellPath: '/bin/backlog',
        shellArgs: ['init'],
      })
    );
  });
  it('never installs a missing CLI', async () => {
    await run();
    expect(vscode.window.createTerminal).not.toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).toHaveBeenCalled();
  });
  it('refuses to run after the active project changes', async () => {
    cli();
    vi.mocked(vscode.window.showWarningMessage).mockImplementationOnce(async () => {
      current = undefined;
      return 'Upgrade and Set Up' as never;
    });
    await run();
    expect(vscode.window.createTerminal).not.toHaveBeenCalled();
  });
  it('does not even probe executables in an untrusted workspace', async () => {
    Object.assign(vscode.workspace, { isTrusted: false });
    try {
      await run();
    } finally {
      Object.assign(vscode.workspace, { isTrusted: true });
    }
    expect(BacklogCli.isAvailable).not.toHaveBeenCalled();
    expect(vscode.window.createTerminal).not.toHaveBeenCalled();
  });
});
