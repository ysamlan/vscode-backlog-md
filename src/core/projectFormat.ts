import { realpathSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { load } from 'js-yaml';
import {
  normalizeProjectBacklogDirectory,
  resolveBacklogDirectory,
} from './resolveBacklogDirectory';
import { checkStorage, checkProjectStorage, localPath } from './storagePaths';
import { bodyStart, findQuestionSection } from './sectionScanner';

export type KnownFormat = '1.x' | '2.x';
export type DataFormat = KnownFormat | 'ambiguous' | 'invalid' | 'unsupported';

const refusal = {
  '2.x':
    'This operation is read-only for Backlog.md 2.x. Use the project’s 2.x CLI to make this change.',
  ambiguous: 'Choose the Backlog.md data format for this project before editing.',
  invalid:
    'Cannot safely edit this backlog. Check the project configuration and reload the workspace.',
  unsupported: 'Unsupported Backlog.md data version. Update the extension before editing.',
};

type Settings = Record<string, unknown>;

function readSettings(text: string): Settings {
  const value = load(text) ?? {};
  if (typeof value !== 'object' || Array.isArray(value) || value instanceof Date) {
    throw new Error('Expected a configuration mapping');
  }
  return value as Settings;
}

// v2.0.1 used 2. Later releases record the data conversion, not the installed CLI.
function marker(config: Settings): DataFormat | undefined {
  if (!Object.hasOwn(config, 'backlog_data_version')) return;
  const version = config.backlog_data_version;
  if (version === 2 || version === '2') return '2.x';
  const match = typeof version === 'string' && /^v?(\d+)\.\d+\.\d+$/.exec(version);
  if (!match) return 'invalid';
  return match[1] === '2' ? '2.x' : 'unsupported';
}

/** The CLI consults only its selected on-disk config, never a session choice. */
export function hasStoredV2Marker(root: string): boolean {
  const { configPath, configSource } = resolveBacklogDirectory(root);
  if (!configPath) return false;
  const settings = readSettings(readFileSync(configPath, 'utf8'));
  // The 1.x resolver accepted both spellings. A 2.x CLI could silently pick a different folder.
  if (configSource === 'root' && ('projectName' in settings || 'backlogDirectory' in settings)) {
    throw new Error(
      'Use project_name and backlog_directory in backlog.config.yml before running 2.x setup.'
    );
  }
  return marker(settings) === '2.x';
}

function readOptional(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

/** Path-only creation APIs have no workspace root. Only accept an ancestor
 * config if it explicitly selects this exact directory, even if named "backlog". */
export function ownerOf(backlogPath: string): string {
  const parent = dirname(resolve(backlogPath));
  for (let dir = dirname(parent); dir !== dirname(dir); dir = dirname(dir)) {
    const config = join(dir, 'backlog.config.yml');
    if (!existsSync(config)) continue;
    const top = readSettings(readFileSync(config, 'utf8'));
    const relative = normalizeProjectBacklogDirectory(
      String(top.backlog_directory ?? top.backlogDirectory ?? '')
    );
    if (relative && resolve(dir, relative) === resolve(backlogPath)) return dir;
  }
  return parent;
}

function hasNewFields(text: string): boolean {
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1];
  if (header && /^(?:workflow_history|field_updated_at|decisions):/m.test(header)) return true;
  if (!text.includes('<!-- SECTION:QUESTIONS:')) return false;
  try {
    return !!findQuestionSection(text.slice(bodyStart(text)));
  } catch {
    // Unpaired markers need the same protection as a well-formed question.
    return true;
  }
}

/** Bound to a single parser. No global CLI lookup, config writes or persistent overrides. */
export class ProjectFormat {
  private choice?: KnownFormat;
  private snapshot?: string;
  private recordEvidence?: boolean;
  onBlocked?: (format: Exclude<DataFormat, '1.x'>, message: string) => void;

  private readonly physicalRoot?: string;
  constructor(
    readonly backlogPath: string,
    private projectRoot?: string
  ) {
    if (projectRoot && existsSync(projectRoot)) this.physicalRoot = realpathSync(projectRoot);
  }

  /** The opened folder can itself be an alias, but it cannot change targets
   * under the current editor, even if a new target has identical IDs. */
  private checkLocation() {
    const dir = this.projectRoot ?? ownerOf(this.backlogPath);
    if (this.physicalRoot && realpathSync(dir) !== this.physicalRoot)
      throw new Error('The selected project moved. Reopen the project before editing.');
    checkStorage(dir, 'backlog.config.yml');
    checkStorage(dir, this.backlogPath);
    checkStorage(this.backlogPath, 'config.yml');
    checkStorage(this.backlogPath, 'config.yaml');
    return dir;
  }

  canReadStorage(): boolean {
    try {
      this.checkLocation();
      return true;
    } catch {
      return false;
    }
  }

  get sessionChoice() {
    this.resolve();
    return this.choice;
  }

  invalidateRecords(filePath?: string): void {
    if (filePath && this.recordEvidence === false) {
      // A normal autosave only needs to check the changed file.
      try {
        this.checkLocation();
        checkStorage(this.backlogPath, filePath);
        this.recordEvidence = hasNewFields(readOptional(filePath) ?? '');
        return;
      } catch {
        // Retry the full scan before writing.
      }
    }
    this.recordEvidence = undefined;
  }

  /** Only unmarked projects need this check. Reuse the result until Markdown changes. */
  private hasNewRecords(): boolean {
    if (this.recordEvidence !== undefined) return this.recordEvidence;
    for (const folder of ['tasks', 'drafts', 'completed', 'archive/tasks', 'archive/drafts']) {
      const dir = join(this.backlogPath, folder);
      if (!localPath(this.backlogPath, dir) || !existsSync(dir)) continue;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
        const text = readFileSync(join(dir, entry.name), 'utf8');
        if (hasNewFields(text)) {
          this.recordEvidence = true;
          return true;
        }
      }
    }
    this.recordEvidence = false;
    return false;
  }

  resolve(target?: string): DataFormat {
    try {
      const projectRoot = this.checkLocation();
      if (target) checkStorage(this.backlogPath, target);
      const root = readOptional(join(projectRoot, 'backlog.config.yml'));
      const folder =
        readOptional(join(this.backlogPath, 'config.yml')) ??
        readOptional(join(this.backlogPath, 'config.yaml'));
      const snapshot = JSON.stringify([root, folder]);
      if (this.snapshot !== snapshot) {
        this.snapshot = snapshot;
        this.choice = undefined;
        this.invalidateRecords();
      }
      const top = readSettings(root ?? '');
      const local = readSettings(folder ?? '');
      const directory = top.backlog_directory ?? top.backlogDirectory;
      if (directory !== undefined) {
        const relative = normalizeProjectBacklogDirectory(String(directory));
        if (!relative || resolve(projectRoot, relative) !== resolve(this.backlogPath))
          return 'invalid';
      } else if (
        resolve(dirname(this.backlogPath)) !== resolve(projectRoot) ||
        (folder === undefined && !['backlog', '.backlog'].includes(basename(this.backlogPath)))
      ) {
        // A custom directory must still have a config binding it to its project.
        return 'invalid';
      }
      const versions = [marker(top), marker(local)];
      if (versions.includes('invalid')) return 'invalid';
      if (versions.includes('unsupported')) return 'unsupported';
      if (versions.includes('2.x')) return '2.x';

      // Unmarked 2.0.0 projects can look like legacy projects. Both versions support
      // projects, filesystem_only, and completed/. A bare list of names isn't enough.
      for (const config of [top, local]) {
        if (
          'decision_statuses' in config ||
          'auto_assign_document_ids' in config ||
          (Array.isArray(config.projects) &&
            config.projects.some(
              (p) =>
                typeof p === 'string' &&
                (/[\\/]/.test(p) ||
                  statSync(join(projectRoot, p), { throwIfNoEntry: false })?.isDirectory())
            ))
        ) {
          return this.choice ?? 'ambiguous';
        }
      }
      // Watch notifications may arrive after an edit starts. Recheck the actual target.
      if (target && this.recordEvidence === false) this.invalidateRecords(target);
      return this.hasNewRecords() ? (this.choice ?? 'ambiguous') : '1.x';
    } catch {
      return 'invalid';
    }
  }

  /** An explicit choice does not migrate completed records out of the old archive. */
  isUnmarkedModern(): boolean {
    return this.resolve() === '2.x' && this.choice === '2.x';
  }

  choose(format: KnownFormat): void {
    if (this.resolve() === 'ambiguous') this.choice = format;
  }

  assertLegacyWrite(target?: string): void {
    checkProjectStorage(this.checkLocation(), this.backlogPath);
    if (target) checkStorage(this.backlogPath, target);
    const format = this.resolve(target);
    if (format === '1.x') return;
    this.onBlocked?.(format, refusal[format]);
    throw new Error(refusal[format]);
  }

  /** Only for operations with writers for both formats. Pin the choice across async reads. */
  taskEditFormat(target?: string, expected?: KnownFormat): KnownFormat {
    checkProjectStorage(this.checkLocation(), this.backlogPath);
    if (target) checkStorage(this.backlogPath, target);
    const format = this.resolve(target);
    if (format !== '1.x' && format !== '2.x') {
      this.onBlocked?.(format, refusal[format]);
      throw new Error(refusal[format]);
    }
    if (expected && format !== expected) {
      throw new Error(`Backlog.md format changed to ${format}. Reload the task before editing.`);
    }
    return format;
  }
}
