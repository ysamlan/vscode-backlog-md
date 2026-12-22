import * as fs from 'fs';
import * as path from 'path';
import type { KnownFormat } from './projectFormat';
import { normalizeProjectBacklogDirectory } from './resolveBacklogDirectory';
import { checkStorage } from './storagePaths';

export interface InitBacklogOptions {
  format?: KnownFormat;
  backlogDir?: string;
  filesystemOnly?: boolean;
  projectName: string;
  taskPrefix: string;
  statuses: string[];
  // Advanced options (all optional — omitted fields use upstream defaults)
  checkActiveBranches?: boolean;
  remoteOperations?: boolean;
  activeBranchDays?: number;
  bypassGitHooks?: boolean;
  autoCommit?: boolean;
  zeroPaddedIds?: number;
  defaultEditor?: string;
  defaultPort?: number;
  autoOpenBrowser?: boolean;
}

const TASK_PREFIX_PATTERN = /^[a-zA-Z]+$/;

export function validateTaskPrefix(prefix: string, format: KnownFormat = '1.x'): boolean {
  return (
    TASK_PREFIX_PATTERN.test(prefix) &&
    (format === '1.x' || !/^(draft|doc|decision)$/i.test(prefix))
  );
}

export function newBacklogDirectory(input: string): string {
  const dir = normalizeProjectBacklogDirectory(input);
  // Both the extension and the CLI read the root locator one line at a time.
  if (
    !dir ||
    /[\p{Cc}"<>:|?*]/u.test(input) ||
    dir.split('/').some((part) => /^(?:\.{1,2}|\.git|backlog\.config\.yml)$/i.test(part))
  )
    throw new Error('Choose a project-relative folder, such as planning/board.');
  return dir;
}

export function validStatuses(values: string[]) {
  const keys = values.map((s) => s.trim().toLowerCase());
  return (
    !keys.includes('draft') &&
    keys.length >= 2 &&
    !keys.includes('') &&
    new Set(keys).size === keys.length
  );
}

/** Match 2.0.5 init in a fresh directory without installing instructions,
 * initializing Git or writing the host machine's EDITOR into the project. */
function modernConfig(options: InitBacklogOptions) {
  const { projectName, statuses, taskPrefix, filesystemOnly = false } = options;
  const directory = newBacklogDirectory(options.backlogDir ?? 'backlog');
  if (!projectName.trim() || !validStatuses(statuses))
    throw new Error(
      'Enter a project name and at least two distinct board statuses. Draft is reserved.'
    );
  for (const [name, value, min, max] of [
    ['branch age', options.activeBranchDays, 0, Number.MAX_SAFE_INTEGER],
    ['port', options.defaultPort, 1, 65535],
    ['padding', options.zeroPaddedIds, 0, 10],
  ] as const)
    if (value !== undefined && (!Number.isInteger(value) || value < min || value > max))
      throw new Error('Invalid ' + name);
  const config = {
    project_name: projectName,
    backlog_data_version: 'v2.0.2',
    default_status: statuses[0],
    statuses,
    labels: [],
    date_format: 'yyyy-mm-dd',
    max_column_width: 20,
    default_editor: options.defaultEditor || undefined,
    auto_open_browser: options.autoOpenBrowser ?? true,
    default_port: options.defaultPort ?? 6420,
    browser_hostname: '127.0.0.1',
    remote_operations: !filesystemOnly && (options.remoteOperations ?? true),
    auto_commit: !filesystemOnly && (options.autoCommit ?? false),
    filesystem_only: filesystemOnly,
    zero_padded_ids: options.zeroPaddedIds || undefined,
    bypass_git_hooks: !filesystemOnly && (options.bypassGitHooks ?? false),
    auto_assign_document_ids: true,
    check_active_branches: !filesystemOnly && (options.checkActiveBranches ?? true),
    active_branch_days: options.activeBranchDays ?? 0,
    task_prefix: taskPrefix,
    backlog_directory: ['backlog', '.backlog'].includes(directory) ? undefined : directory,
  };
  return (
    Object.entries(config)
      .filter(([, value]) => value !== undefined)
      .map(
        ([key, value]) =>
          key +
          ': ' +
          (Array.isArray(value)
            ? '[' + value.map((v) => JSON.stringify(v)).join(', ') + ']'
            : JSON.stringify(value))
      )
      .join('\n') + '\n'
  );
}

export function generateConfigYml(options: InitBacklogOptions): string {
  if (!validateTaskPrefix(options.taskPrefix, options.format))
    throw new Error(
      'Invalid task prefix. Use letters only and avoid reserved 2.x prefixes draft, doc and decision.'
    );
  if (options.format === '2.x') return modernConfig(options);
  const esc = (s: string) => s.replace(/"/g, '\\"');
  const statusList = options.statuses.map((s) => `"${esc(s)}"`).join(', ');
  const defaultStatus = esc(options.statuses[0] ?? 'To Do');

  // Field order and format matches upstream serializeConfig() for cross-tool consistency
  const lines: string[] = [
    `project_name: "${esc(options.projectName)}"`,
    `default_status: "${defaultStatus}"`,
    `statuses: [${statusList}]`,
    `labels: []`,
    `milestones: []`,
    `date_format: yyyy-mm-dd`,
    `max_column_width: 20`,
  ];

  // Advanced fields — only written when explicitly set (matching upstream conditional output)
  if (options.defaultEditor) {
    lines.push(`default_editor: "${esc(options.defaultEditor)}"`);
  }
  if (typeof options.autoOpenBrowser === 'boolean') {
    lines.push(`auto_open_browser: ${options.autoOpenBrowser}`);
  }
  if (typeof options.defaultPort === 'number') {
    lines.push(`default_port: ${options.defaultPort}`);
  }
  if (typeof options.remoteOperations === 'boolean') {
    lines.push(`remote_operations: ${options.remoteOperations}`);
  }
  if (typeof options.autoCommit === 'boolean') {
    lines.push(`auto_commit: ${options.autoCommit}`);
  }
  if (typeof options.zeroPaddedIds === 'number') {
    lines.push(`zero_padded_ids: ${options.zeroPaddedIds}`);
  }
  if (typeof options.bypassGitHooks === 'boolean') {
    lines.push(`bypass_git_hooks: ${options.bypassGitHooks}`);
  }
  if (typeof options.checkActiveBranches === 'boolean') {
    lines.push(`check_active_branches: ${options.checkActiveBranches}`);
  }
  if (typeof options.activeBranchDays === 'number') {
    lines.push(`active_branch_days: ${options.activeBranchDays}`);
  }

  // task_prefix always last (matches upstream)
  lines.push(`task_prefix: "${options.taskPrefix}"`);
  lines.push('');

  return lines.join('\n');
}

const DIRECTORIES = [
  'tasks',
  'drafts',
  path.join('archive', 'tasks'),
  path.join('archive', 'drafts'),
  path.join('archive', 'milestones'),
  'docs',
  'decisions',
  'milestones',
];

export function initializeBacklog(workspaceRoot: string, options: InitBacklogOptions): string {
  const configContent = generateConfigYml(options);
  const dir =
    options.format === '2.x' ? newBacklogDirectory(options.backlogDir ?? 'backlog') : 'backlog';
  const backlogPath = path.join(workspaceRoot, dir);
  const rootConfig = path.join(workspaceRoot, 'backlog.config.yml');
  const configPath = ['backlog', '.backlog'].includes(dir)
    ? path.join(backlogPath, 'config.yml')
    : rootConfig;
  for (const existing of new Set([
    path.join(workspaceRoot, 'backlog'),
    path.join(workspaceRoot, '.backlog'),
    rootConfig,
    backlogPath,
  ])) {
    checkStorage(workspaceRoot, existing);
    if (fs.existsSync(existing))
      throw new Error(`Backlog folder or config already exists at ${existing}`);
  }
  // Claim the leaf exclusively. Never reuse a collection created during setup.
  fs.mkdirSync(path.dirname(backlogPath), { recursive: true });
  fs.mkdirSync(backlogPath);
  for (const folder of DIRECTORIES) {
    fs.mkdirSync(path.join(backlogPath, folder), { recursive: true });
  }
  fs.writeFileSync(configPath, configContent, { encoding: 'utf-8', flag: 'wx' });
  return backlogPath;
}
