import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { BacklogCli, cliLauncher } from './BacklogCli';
import { hasStoredV2Marker } from './projectFormat';
import type { BacklogParser } from './BacklogParser';

interface SetupCli {
  path: string;
  version?: string;
  project: boolean;
}

/** Read package metadata without executing a project script to discover its version. */
function projectCli(root: string): SetupCli | undefined {
  const folder = join(root, 'node_modules', 'backlog.md');
  const manifest = join(folder, 'package.json');
  const path = join(folder, 'cli.js');
  if (!existsSync(manifest) && !existsSync(path)) return;
  try {
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    if (pkg.name === 'backlog.md' && typeof pkg.version === 'string' && existsSync(path)) {
      return { path, version: pkg.version, project: true };
    }
  } catch {
    // A broken project install must not silently select a different global CLI.
  }
  return { path, project: true };
}

async function resolveCli(root: string): Promise<SetupCli | undefined> {
  const installed = projectCli(root);
  if (installed) return installed;
  BacklogCli.clearCache();
  const global = await BacklogCli.isAvailable();
  if (global.available && global.path)
    return { path: global.path, version: global.version, project: false };
}

/** Only this explicit command can invoke init. No automatic install or data conversion. */
export async function setupAgentIntegration(
  root: string,
  parser: BacklogParser,
  isCurrent: () => boolean
): Promise<void> {
  if (!vscode.workspace.isTrusted) {
    await vscode.window.showInformationMessage('Agent setup requires a trusted workspace.');
    return;
  }
  const format = parser.format.resolve();
  if (format === 'invalid' || format === 'unsupported') {
    await vscode.window.showErrorMessage(
      'Review the Backlog configuration and data version before setting up agents.'
    );
    return;
  }
  const cli = await resolveCli(root);
  if (!isCurrent()) return;
  if (!cli) {
    const action = await vscode.window.showInformationMessage(
      'Install the Backlog.md CLI for this project to set up agents. You can browse the board without it.',
      'Installation Guide'
    );
    if (action === 'Installation Guide')
      await vscode.env.openExternal(
        vscode.Uri.parse('https://github.com/MrLesk/Backlog.md#installation')
      );
    return;
  }

  const version = /^(?:backlog(?:\.md)?\s+)?v?([12])\.\d+\.\d+$/i.exec(cli.version ?? '');
  if (!version || (version[1] === '1' && format !== '1.x')) {
    await vscode.window.showErrorMessage(
      `Cannot use ${cli.path} (${cli.version ?? 'unknown version'}) with this backlog. Check the project CLI version.`
    );
    return;
  }

  const marked = version[1] === '2' && hasStoredV2Marker(root);
  const upgrade = version[1] === '2' && !marked;
  const action = upgrade ? 'Upgrade and Set Up' : 'Set Up';
  const withoutGit = async () =>
    version[1] === '2' && (await parser.getConfig()).filesystem_only === true;
  const filesystemOnly = await withoutGit();
  if (!isCurrent() || !vscode.workspace.isTrusted) return;
  const effects = [
    filesystemOnly ? 'This project uses local files only. Setup will run with --no-git.' : '',
    `Directory: ${root}`,
    `CLI: ${cli.path}`,
    upgrade
      ? 'This can upgrade 1.x data to 2.x, convert project categories to labels and move finished records to completed/. Commit or back up your work first.'
      : '',
    version[1] === '2'
      ? 'Init refreshes managed Backlog instructions in AGENTS.md and CLAUDE.md and may update project data. It replaces retired MCP guidance. Review any old MCP server settings separately.'
      : 'Init can update project configuration and agent instructions.',
  ]
    .filter(Boolean)
    .join('\n\n');
  const answer = await vscode.window.showWarningMessage(
    `Run backlog init with ${cli.project ? 'project' : 'global'} CLI ${cli.version}?`,
    { modal: true, detail: effects },
    action
  );
  if (answer !== action || !isCurrent() || !vscode.workspace.isTrusted) return;
  const latest = await resolveCli(root);
  const stillFilesystemOnly = await withoutGit();
  if (
    !isCurrent() ||
    !vscode.workspace.isTrusted ||
    stillFilesystemOnly !== filesystemOnly ||
    latest?.path !== cli.path ||
    latest?.version !== cli.version ||
    (version[1] === '2' && hasStoredV2Marker(root) !== marked) ||
    parser.format.resolve() !== format
  ) {
    await vscode.window.showInformationMessage('The project or CLI changed. Review setup again.');
    return;
  }

  // Use an argument array so a path containing shell characters stays a single argument.
  const launcher = cliLauncher(cli.path);
  const terminal = vscode.window.createTerminal({
    name: 'Backlog Agent Setup',
    cwd: root,
    shellPath: launcher.executable,
    shellArgs: [...launcher.args, 'init', ...(filesystemOnly ? ['--no-git'] : [])],
    // Both 1.x and 2.x prefer BACKLOG_CWD over the terminal's current directory.
    env: { BACKLOG_CWD: root, ...launcher.env },
  });
  terminal.show();
}
