import { getInitOptions } from '../../providers/initWizard';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { load } from 'js-yaml';
import { initializeBacklog, type InitBacklogOptions } from '../../core/initBacklog';
import { resolveBacklogDirectory } from '../../core/resolveBacklogDirectory';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';
import { GitBranchService } from '../../core/GitBranchService';

let root: string;
// Do not let BACKLOG_CWD, Git overrides or a developer's global config
// redirect CLI initialization or migration outside this fixture.
function fixtureEnv() {
  return {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: root,
    USERPROFILE: root,
    TMPDIR: root,
    TMP: root,
    TEMP: root,
    GIT_CONFIG_GLOBAL: join(root, 'empty'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.org',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.org',
  };
}
const defaults: InitBacklogOptions = {
  format: '2.x',
  projectName: 'Example',
  taskPrefix: 'task',
  statuses: ['To Do', 'In Progress', 'Done'],
};
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'new-backlog-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.mocked(vscode.window.showQuickPick).mockReset();
  vi.mocked(vscode.window.showInputBox).mockReset();
  rmSync(root, { recursive: true, force: true });
});

it.each(['backlog', '.backlog', 'planning/board'])(
  'agrees with the pinned CLI at %s and reads it back',
  async (backlogDir) => {
    const filesystemOnly = backlogDir !== 'backlog';
    const taskPrefix = filesystemOnly ? 'Biz' : 'task';
    const args = [
      '--defaults',
      '--no-agent-instructions',
      '--backlog-dir',
      backlogDir,
      '--task-prefix',
      taskPrefix,
    ];
    const cli = resolve('node_modules/backlog.md/cli.js');
    const env = fixtureEnv();
    const cwd = join(root, 'cli');
    mkdirSync(cwd);
    if (filesystemOnly) args.push('--no-git');
    else execFileSync('git', ['init', '-q'], { cwd, env });
    execFileSync(process.execPath, [cli, 'init', 'Example', ...args], { cwd, env, stdio: 'pipe' });
    const generated = resolveBacklogDirectory(cwd);
    const expected = load(readFileSync(generated.configPath!, 'utf8'));
    const project = join(root, 'extension');
    mkdirSync(project);
    const data = initializeBacklog(project, {
      ...defaults,
      filesystemOnly,
      backlogDir,
      taskPrefix,
    });
    const result = resolveBacklogDirectory(project);
    expect(data).toBe(join(project, backlogDir));
    expect(result.backlogPath).toBe(data);
    expect(result.configSource).toBe(generated.configSource);
    expect(load(readFileSync(result.configPath!, 'utf8'))).toEqual(expected);
    expect(readdirSync(project)).not.toContain('AGENTS.md');
    expect(new BacklogParser(data, result.configPath!, project).format.resolve()).toBe('2.x');
    if (filesystemOnly) {
      const parser = new BacklogParser(data, result.configPath!, project, true);
      const branches = vi.spyOn(GitBranchService.prototype, 'linkedBacklogs');
      await new BacklogWriter().createTask(data, { title: 'From extension' }, parser);
      expect((await parser.getTasksWithCrossBranch())[0]?.id).toBe('BIZ-1');
      expect(branches).not.toHaveBeenCalled();
      const read = execFileSync(process.execPath, [cli, 'task', 'view', 'BIZ-1', '--plain'], {
        cwd: project,
        env,
        encoding: 'utf8',
      });
      expect(read).toContain('From extension');
    }
  }
);
it('quotes custom statuses and names and suppresses Git features together', () => {
  const statuses = ['Ready: "list"', 'Completed'];
  const data = initializeBacklog(root, {
    ...defaults,
    projectName: 'Acme\\Dev',
    statuses,
    filesystemOnly: true,
    remoteOperations: true,
    autoCommit: true,
    checkActiveBranches: true,
    bypassGitHooks: true,
  });
  expect(load(readFileSync(join(data, 'config.yml'), 'utf8'))).toMatchObject({
    project_name: 'Acme\\Dev',
    statuses,
    default_status: statuses[0],
    filesystem_only: true,
    auto_commit: false,
    bypass_git_hooks: false,
    check_active_branches: false,
    remote_operations: false,
  });
});
it.each([
  { taskPrefix: 'dOC' },
  { taskPrefix: 'Draft' },
  { taskPrefix: 'decision' },
  { backlogDir: '../other' },
  { backlogDir: '/' },
  { backlogDir: '.git/hooks' },
  { backlogDir: 'project\tdata' },
  { backlogDir: 'C:\\other' },
  { activeBranchDays: -1 },
  { statuses: ['A', 'a'] },
  { statuses: ['Draft', 'Done'] },
  { statuses: ['Ready', 'dRaFt', 'Done'] },
  { projectName: ' ' },
])('validates %o before creating anything', (values) => {
  expect(() => initializeBacklog(root, { ...defaults, ...values })).toThrow();
  expect(readdirSync(root)).toEqual([]);
});
it('protects existing collections and refuses redirected storage', () => {
  mkdirSync(join(root, 'old'));
  const config = join(root, 'old/config.yml');
  writeFileSync(config, 'project_name: Old\n');
  symlinkSync(join(root, 'old'), join(root, 'alias'), 'junction');
  for (const backlogDir of ['old', 'alias/data'])
    expect(() => initializeBacklog(root, { ...defaults, backlogDir })).toThrow();
  expect(readFileSync(config, 'utf8')).toBe('project_name: Old\n');
  expect(readdirSync(join(root, 'old'))).toEqual(['config.yml']);
});
it('keeps legacy initialization unmarked', () => {
  const path = initializeBacklog(root, { ...defaults, format: '1.x' });
  expect(new BacklogParser(path).format.resolve()).toBe('1.x');
});

const pick = vi.mocked(vscode.window.showQuickPick);
const text = vi.mocked(vscode.window.showInputBox);
it('requires a format choice even for quick init and allows cancelling', async () => {
  pick.mockResolvedValueOnce(undefined);
  expect(await getInitOptions(root, true)).toBeUndefined();
  expect(text).not.toHaveBeenCalled();
  pick.mockImplementationOnce(async (items) => (await items)[2]);
  expect(await getInitOptions(root, true)).toMatchObject({ format: '1.x', taskPrefix: 'task' });
});
it('offers filesystem-only setup without Git prompts and stops if a later prompt is cancelled', async () => {
  const repoCheck = vi.spyOn(GitBranchService.prototype, 'isGitRepository');
  pick.mockImplementationOnce(async (items) => (await items)[1]);
  text
    .mockResolvedValueOnce('Example')
    .mockResolvedValueOnce('planning/data')
    .mockResolvedValueOnce('ABC')
    .mockResolvedValueOnce('Ready, Done');
  pick.mockResolvedValueOnce('Yes' as never).mockResolvedValueOnce(undefined);
  expect(await getInitOptions(root, false)).toBeUndefined();
  expect(repoCheck).not.toHaveBeenCalled();
  expect(pick).toHaveBeenCalledTimes(3);
  expect(pick.mock.calls[2][1]?.placeHolder).toMatch(/zero-padded/i);
  expect(readdirSync(root)).toEqual([]);
});
it('requires confirmation to continue without Git and never creates a repository', async () => {
  pick.mockImplementationOnce(async (items) => (await items)[0]).mockResolvedValueOnce(undefined);
  expect(await getInitOptions(root, true)).toBeUndefined();
  pick
    .mockImplementationOnce(async (items) => (await items)[0])
    .mockImplementationOnce(async (items) => (await items)[0]);
  expect(await getInitOptions(root, true)).toMatchObject({ format: '2.x', filesystemOnly: true });
  expect(readdirSync(root)).toEqual([]);
});
it('recognizes a nested project in an existing repository', async () => {
  execFileSync('git', ['init', '-q'], { cwd: root, env: fixtureEnv() });
  const child = join(root, 'nested');
  mkdirSync(child);
  pick.mockImplementationOnce(async (items) => (await items)[0]);
  expect(await getInitOptions(child, true)).toMatchObject({ format: '2.x', filesystemOnly: false });
  expect(pick).toHaveBeenCalledOnce();
});
it('accepts zero branch days on 2.x and retains all customization fields', async () => {
  execFileSync('git', ['init', '-q'], { cwd: root, env: fixtureEnv() });
  pick.mockImplementationOnce(async (items) => (await items)[0]);
  text
    .mockResolvedValueOnce('Example')
    .mockResolvedValueOnce('.backlog')
    .mockResolvedValueOnce('ABC')
    .mockResolvedValueOnce('Ready, Done')
    .mockResolvedValueOnce('0')
    .mockResolvedValueOnce('');
  for (const answer of ['Yes', 'Yes', 'No', 'No', 'No', 'No', 'No'])
    pick.mockResolvedValueOnce(answer as never);
  expect(await getInitOptions(root, false)).toMatchObject({
    format: '2.x',
    filesystemOnly: false,
    backlogDir: '.backlog',
    activeBranchDays: 0,
    remoteOperations: false,
    taskPrefix: 'ABC',
    statuses: ['Ready', 'Done'],
  });
  const check = text.mock.calls[4][0]?.validateInput;
  if (!check) throw new Error('Missing branch age validator');
  expect(check('0')).toBeNull();
  expect(check('2bad')).toBeTruthy();
});
