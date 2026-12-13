import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as yaml from 'js-yaml';
import matter from 'gray-matter';
import {
  canonicalTaskId,
  isArchivedTask,
  Milestone,
  Task,
  taskIdPrefix,
  taskIdsEqual,
  TaskPriority,
  TaskStatus,
} from './types';
import { normalizePriorityValue } from './priorityConfig';
import { ARCHIVED_TASK_FOLDERS, BacklogParser, CHECKLIST_ITEM_PATTERN } from './BacklogParser';
import { formatUtcTimestamp, normalizeDueDate, normalizeStoredTimestamp } from './utcTimestamp';
import { FRONTMATTER_SCHEMA, REWRITE_SCHEMA, untagOwnedTimestamps } from './frontmatterSchema';
import { isDeepStrictEqual } from 'util';
import { BLOCK_MARKER_PATTERN, createFenceTracker, hasEndMarker } from './taskComments';

/**
 * Compute an MD5 hash of file content for conflict detection
 */
export function computeContentHash(content: string): string {
  return crypto.createHash('md5').update(content).digest('hex');
}

/**
 * Detect whether content uses CRLF line endings.
 * Returns true if the content contains \r\n (CRLF).
 */
export function detectCRLF(content: string): boolean {
  return content.includes('\r\n');
}

/**
 * Normalize line endings to LF for internal processing.
 */
export function normalizeToLF(content: string): string {
  return content.replace(/\r\n/g, '\n');
}

/**
 * Restore CRLF line endings if the original content used them.
 */
export function restoreLineEndings(content: string, useCRLF: boolean): string {
  if (!useCRLF) return content;
  return content.replace(/\n/g, '\r\n');
}

/**
 * Produce a `created_date` / `updated_date` value in the upstream v1.55+ canonical
 * format (`YYYY-MM-DDTHH:mm:ssZ`, explicit UTC). Matches Backlog.md so round-trips
 * don't churn timestamps between tools.
 */
export function nowTimestamp(): string {
  return formatUtcTimestamp();
}

/**
 * Error thrown when a file has been modified externally
 */
export class FileConflictError extends Error {
  code = 'CONFLICT' as const;
  currentContent: string;

  constructor(message: string, currentContent: string) {
    super(message);
    this.name = 'FileConflictError';
    this.currentContent = currentContent;
  }
}

/**
 * Folders whose task files reserve a task ID: the board plus every archived task folder.
 * Upstream Backlog.md (v1.54+) never reuses the ID of an archived task. Drafts have their
 * own DRAFT-N namespace, so archive/drafts/ is not included.
 */
/** Body section titles, as headings name them (upstream's title matching). */
const DECISION_SECTION_NAMES = ['Context', 'Decision', 'Consequences', 'Alternatives'] as const;

const SECTION_TITLES = {
  description: /^description$/i,
  acceptanceCriteria: /^acceptance criteria$/i,
  definitionOfDone: /^definition of done$/i,
  implementationPlan: /^(?:implementation )?plan$/i,
  implementationNotes: /^(?:implementation )?notes$/i,
  comments: /^comments$/i,
  finalSummary: /^(?:final )?summary$/i,
};

/**
 * Where upstream's updateStructuredSections adds a missing section: the first anchor the body
 * has wins; with none, the section goes at `fallback`.
 */
interface SectionPlacement {
  anchors: Array<['after' | 'before', RegExp]>;
  fallback: 'start' | 'end';
}

const TASK_ID_FOLDERS = [
  'tasks',
  ...ARCHIVED_TASK_FOLDERS.filter((folder) => folder !== 'archive/drafts'),
];

/**
 * config.yml's default_assignee may be a single string or (since upstream v1.50)
 * a list. Either way a new task gets a flat assignee list.
 */
/**
 * Whether a dependency or parent ID held by `holderId` names `taskId`. Leading zeros and case
 * are cosmetic, and a bare number such as `5` means the holder's own prefix, as upstream.
 */
function isLinkTo(value: string, taskId: string, holderId: string): boolean {
  return canonicalTaskId(value, taskIdPrefix(holderId)) === canonicalTaskId(taskId);
}

/**
 * References are free text (URLs, paths, IDs), so only an explicitly prefixed ID counts as a
 * link to a task: `task-005` points at TASK-5, a bare `5` does not.
 */
function isReferenceTo(value: string, taskId: string): boolean {
  return taskIdPrefix(value) !== undefined && taskIdsEqual(value, taskId);
}

/**
 * Remove the entries in a record's raw `dependencies` and `references` that point at
 * `taskId`, leaving every other entry (including structured ones) exactly as written.
 * Returns whether anything was removed.
 */
function removeLinksTo(frontmatter: FrontmatterData, taskId: string, holderId: string): boolean {
  let changed = false;
  const strip = (field: 'dependencies' | 'references', matches: (value: string) => boolean) => {
    const raw = frontmatter[field];
    // The parser reads a scalar (`dependencies: TASK-2`) as a one-item list; so does this
    const isScalar = typeof raw === 'string' || typeof raw === 'number';
    if (!Array.isArray(raw) && !isScalar) return;
    const values: unknown[] = isScalar ? [raw] : (raw as unknown[]);
    const kept = values.filter(
      (value) =>
        !(typeof value === 'string' || typeof value === 'number') || !matches(String(value))
    );
    if (kept.length !== values.length) {
      // Raw YAML may hold non-string entries; they are written back exactly as read
      frontmatter[field] = kept as string[];
      changed = true;
    }
  };
  strip('dependencies', (value) => isLinkTo(value, taskId, holderId));
  strip('references', (value) => isReferenceTo(value, taskId));
  return changed;
}

/**
 * Section text without the blank lines around it, for telling whether a save changes it.
 * Leading spaces on the first line stay: they can make it a code block.
 */
function sectionContent(text: string): string {
  return text.replace(/^(?:[ \t]*\n)+/, '').trimEnd();
}

/**
 * A checklist's items as the parser reads them (upstream's model, which checklistItemsEqual
 * compares): the #id (or, without one, its position), whether checked, and the text.
 */
function checklistItems(text: string): Array<[number, boolean, string]> {
  const items: Array<[number, boolean, string]> = [];
  for (const line of text.split('\n')) {
    const match = line.trim().match(CHECKLIST_ITEM_PATTERN);
    if (!match) continue;
    const id = match[2] ? Number.parseInt(match[2], 10) : items.length + 1;
    items.push([id, match[1] !== ' ', match[3].trim()]);
  }
  return items;
}

/**
 * Give every `assignee` and `reporter` list, at any depth, its own copy. A list shared
 * through a YAML alias would be written with an anchor (`assignee: &ref_0`), and both
 * parsers' @-quoting of those lines turns that into invalid YAML.
 */
function unshareQuotedLists(value: unknown, seen = new Set<unknown>()): void {
  if (value === null || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  const record = value as Record<string, unknown>;
  if (!Array.isArray(value)) {
    for (const key of ['assignee', 'reporter']) {
      const list = record[key];
      if (Array.isArray(list)) record[key] = [...list];
    }
  }
  Object.values(record).forEach((child) => unshareQuotedLists(child, seen));
}

/** A list field's value as the parser reads it: trimmed non-empty strings, a scalar as one item. */
function listAsParsed(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return [];
  const items = Array.isArray(value) ? value : [value];
  return items.map((item) => String(item).trim()).filter(Boolean);
}

/**
 * Quote the bare `@name` values in `assignee`/`reporter` lines (`reporter: @alice` is not
 * valid YAML, but the parser accepts it). Only those tokens change; quoted values, other
 * list entries and comments stay exactly as written.
 */
function quoteBareAtValues(yamlText: string): string {
  return yamlText
    .split('\n')
    .map((line) => {
      const match = line.match(/^(\s*(?:assignee|reporter):\s*|\s*-\s+)(.*)$/);
      if (!match) return line;
      return match[1] + match[2].replace(/(^|[[,]\s*)(@[^\s,\]#'"]+)/g, '$1"$2"');
    })
    .join('\n');
}

function defaultAssignees(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

/**
 * Options for creating a new task
 */
export interface CreateTaskOptions {
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  labels?: string[];
  milestone?: string;
  assignee?: string[];
}

/**
 * gray-matter 4.0.3 bundles js-yaml 3. Upstream v1.57.4 patches gray-matter to use js-yaml 4
 * (patches/gray-matter@4.0.3.patch, overrides js-yaml 4.3.2), whose dump quotes fewer strings
 * (a URL, for one). Serialize with js-yaml 4 too, so files round-trip byte-for-byte.
 */
const YAML_ENGINE = {
  engines: {
    yaml: {
      // Only stringify is used: the writer reads frontmatter with js-yaml directly.
      parse: (source: string) => yaml.load(source) as object,
      stringify: (data: object) => yaml.dump(data),
    },
  },
};

/** Which upstream serializer a file's frontmatter follows */
type RecordKind = 'task' | 'document' | 'decision' | 'milestone';

/**
 * How frontmatter is read: for rewriting a record of a kind, or only to look at it, as the
 * parser reads it.
 */
type FrontmatterUse = RecordKind | 'read';

/** The date fields each kind of record owns, whose `!!timestamp` tag a rewrite drops. */
const OWNED_DATE_FIELDS: Record<Exclude<FrontmatterUse, 'read'>, ReadonlySet<string>> = {
  task: new Set(['created_date', 'updated_date', 'due_date']),
  document: new Set(['created_date', 'updated_date']),
  decision: new Set(['date', 'updated_date']),
  milestone: new Set(),
};

/**
 * Raw frontmatter structure for YAML serialization
 */
interface FrontmatterData {
  id?: string;
  title?: string;
  status?: string;
  priority?: string;
  milestone?: string;
  labels?: string[];
  assignee?: string[];
  reporter?: string;
  dependencies?: string[];
  references?: string[];
  documentation?: string[];
  type?: string;
  parent_task_id?: string;
  subtasks?: string[];
  created_date?: string;
  updated_date?: string;
  ordinal?: number;
  [key: string]: unknown;
}

/**
 * Writes changes back to Backlog.md task files
 */
export class BacklogWriter {
  /**
   * Create a new milestone file in backlog/milestones.
   * Mirrors upstream ID allocation semantics by scanning both active and archived milestone files.
   */
  async createMilestone(
    backlogPath: string,
    title: string,
    description?: string,
    parser?: BacklogParser
  ): Promise<Milestone> {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      throw new Error('Milestone title is required');
    }

    const existingMilestones = parser ? await parser.getMilestones() : [];
    const requestedKeys = this.buildMilestoneIdentifierKeys(normalizedTitle);
    const duplicate = existingMilestones.find((milestone) => {
      const milestoneKeys = new Set<string>([
        ...this.buildMilestoneIdentifierKeys(milestone.id),
        ...this.buildMilestoneIdentifierKeys(milestone.name),
      ]);
      for (const key of requestedKeys) {
        if (milestoneKeys.has(key)) {
          return true;
        }
      }
      return false;
    });
    if (duplicate) {
      throw new Error('A milestone with this title or ID already exists');
    }

    const milestonesDir = path.join(backlogPath, 'milestones');
    const archivedMilestonesDir = path.join(backlogPath, 'archive', 'milestones');
    if (!fs.existsSync(milestonesDir)) {
      fs.mkdirSync(milestonesDir, { recursive: true });
    }
    const nextIdNumber = this.getNextMilestoneId(milestonesDir, archivedMilestonesDir);
    const id = `m-${nextIdNumber}`;
    const safeTitle = this.sanitizeMilestoneTitle(normalizedTitle);
    const filename = `${id} - ${safeTitle}.md`;
    const filePath = path.join(milestonesDir, filename);
    const milestoneDescription = description?.trim() || `Milestone: ${normalizedTitle}`;

    const frontmatter: FrontmatterData = { id, title: normalizedTitle };
    const body = `\n## Description\n\n${milestoneDescription}\n`;
    const content = this.reconstructFile(frontmatter, body, 'milestone');
    fs.writeFileSync(filePath, content, 'utf-8');

    return { id, name: normalizedTitle, description: milestoneDescription };
  }

  /**
   * Delete a milestone file from disk.
   */
  async deleteMilestone(milestoneId: string, parser: BacklogParser): Promise<void> {
    const milestones = await parser.getMilestones();
    const milestone = milestones.find((m) => m.id.toLowerCase() === milestoneId.toLowerCase());
    if (!milestone) {
      throw new Error(`Milestone ${milestoneId} not found`);
    }

    const milestonesDir = path.join(parser.getBacklogPath(), 'milestones');
    const files = fs.existsSync(milestonesDir) ? fs.readdirSync(milestonesDir) : [];
    const file = files.find((f) => f.toLowerCase().startsWith(milestone.id.toLowerCase()));
    if (!file) {
      throw new Error(`Milestone file for ${milestoneId} not found`);
    }

    fs.unlinkSync(path.join(milestonesDir, file));
    parser.invalidateMilestoneCache();
  }

  /**
   * Archive a milestone file to archive/milestones/.
   */
  async archiveMilestone(milestoneId: string, parser: BacklogParser): Promise<void> {
    const milestones = await parser.getMilestones();
    const milestone = milestones.find((m) => m.id.toLowerCase() === milestoneId.toLowerCase());
    if (!milestone) {
      throw new Error(`Milestone ${milestoneId} not found`);
    }

    const backlogPath = parser.getBacklogPath();
    const milestonesDir = path.join(backlogPath, 'milestones');
    const archiveDir = path.join(backlogPath, 'archive', 'milestones');

    const files = fs.existsSync(milestonesDir) ? fs.readdirSync(milestonesDir) : [];
    const file = files.find((f) => f.toLowerCase().startsWith(milestone.id.toLowerCase()));
    if (!file) {
      throw new Error(`Milestone file for ${milestoneId} not found`);
    }

    if (!fs.existsSync(archiveDir)) {
      fs.mkdirSync(archiveDir, { recursive: true });
    }

    fs.renameSync(path.join(milestonesDir, file), path.join(archiveDir, file));
    parser.invalidateMilestoneCache();
  }

  /**
   * Rename a milestone: updates the milestone file and all tasks referencing it.
   */
  async renameMilestone(
    milestoneId: string,
    newName: string,
    parser: BacklogParser
  ): Promise<void> {
    const milestones = await parser.getMilestones();
    const milestone = milestones.find((m) => m.id.toLowerCase() === milestoneId.toLowerCase());
    if (!milestone) {
      throw new Error(`Milestone ${milestoneId} not found`);
    }

    const backlogPath = parser.getBacklogPath();
    const milestonesDir = path.join(backlogPath, 'milestones');

    const files = fs.existsSync(milestonesDir) ? fs.readdirSync(milestonesDir) : [];
    const file = files.find((f) => f.toLowerCase().startsWith(milestone.id.toLowerCase()));
    if (!file) {
      throw new Error(`Milestone file for ${milestoneId} not found`);
    }

    const filePath = path.join(milestonesDir, file);
    const rawContent = fs.readFileSync(filePath, 'utf-8');
    const hasCRLF = detectCRLF(rawContent);
    const content = normalizeToLF(rawContent);
    const { frontmatter, body } = this.extractFrontmatterForRewrite(
      content,
      'milestone',
      milestoneId,
      filePath
    );

    const oldName = milestone.name;
    frontmatter.title = newName.trim();
    const updatedContent = restoreLineEndings(
      this.reconstructFile(frontmatter, body, 'milestone'),
      hasCRLF
    );

    // Rename the milestone file
    const safeTitle = this.sanitizeMilestoneTitle(newName.trim());
    const newFileName = `${milestone.id} - ${safeTitle}.md`;
    const newFilePath = path.join(milestonesDir, newFileName);
    fs.writeFileSync(newFilePath, updatedContent, 'utf-8');
    if (newFilePath !== filePath) {
      fs.unlinkSync(filePath);
    }

    // Update all tasks that reference the old milestone name or ID
    const tasks = await parser.getTasks();
    for (const task of tasks) {
      if (
        task.milestone &&
        (task.milestone === oldName || task.milestone.toLowerCase() === milestone.id.toLowerCase())
      ) {
        await this.updateTask(task.id, { milestone: milestone.id }, parser);
      }
    }

    parser.invalidateMilestoneCache();
  }

  /**
   * Update a milestone's description.
   */
  async updateMilestone(
    milestoneId: string,
    updates: { title?: string; description?: string },
    parser: BacklogParser
  ): Promise<void> {
    const milestones = await parser.getMilestones();
    const milestone = milestones.find((m) => m.id.toLowerCase() === milestoneId.toLowerCase());
    if (!milestone) {
      throw new Error(`Milestone ${milestoneId} not found`);
    }

    const milestonesDir = path.join(parser.getBacklogPath(), 'milestones');
    const files = fs.existsSync(milestonesDir) ? fs.readdirSync(milestonesDir) : [];
    const file = files.find((f) => f.toLowerCase().startsWith(milestone.id.toLowerCase()));
    if (!file) {
      throw new Error(`Milestone file for ${milestoneId} not found`);
    }

    const filePath = path.join(milestonesDir, file);
    const rawContent = fs.readFileSync(filePath, 'utf-8');
    const hasCRLF = detectCRLF(rawContent);
    const content = normalizeToLF(rawContent);
    const { frontmatter, body } = this.extractFrontmatterForRewrite(
      content,
      'milestone',
      milestoneId,
      filePath
    );

    if (updates.title) {
      frontmatter.title = updates.title.trim();
    }

    let updatedBody = body;
    if (updates.description !== undefined) {
      // Replace description section content
      const descRegex = /^## Description\n\n[\s\S]*$/m;
      if (descRegex.test(updatedBody)) {
        updatedBody = updatedBody.replace(
          /^(## Description\n\n)[\s\S]*$/m,
          `$1${updates.description}\n`
        );
      } else {
        updatedBody = `\n## Description\n\n${updates.description}\n`;
      }
    }

    const updatedContent = restoreLineEndings(
      this.reconstructFile(frontmatter, updatedBody, 'milestone'),
      hasCRLF
    );
    fs.writeFileSync(filePath, updatedContent, 'utf-8');
    parser.invalidateMilestoneCache();
  }

  /**
   * Archive a task (archive/tasks/) or draft (archive/drafts/). As in upstream Backlog.md
   * v1.54+, the record keeps its ID and status, and the links other tasks hold to it stay.
   */
  async archiveTask(taskId: string, parser: BacklogParser): Promise<string> {
    const task = await this.getTaskOrThrow(taskId, parser);
    if (isArchivedTask(task)) {
      throw new Error(`Task ${task.id} is already archived`);
    }
    const destFolder = task.folder === 'drafts' ? 'archive/drafts' : 'archive/tasks';
    return this.moveTaskToFolder(task, destFolder, parser);
  }

  /**
   * Restore an archived task to tasks/, or an archived draft to drafts/. Tasks in the legacy
   * completed/ folder are archived tasks too and restore to tasks/.
   */
  async restoreArchivedTask(taskId: string, parser: BacklogParser): Promise<string> {
    const task = await this.getTaskOrThrow(taskId, parser);
    if (!isArchivedTask(task)) {
      throw new Error(`Task ${task.id} is not archived`);
    }
    await this.assertSingleArchivedRecord(task, parser);
    // Older versions archived drafts into archive/tasks/; their DRAFT- ID still marks them.
    const isDraft =
      path.basename(path.dirname(task.filePath)) === 'drafts' || /^DRAFT-/i.test(task.id);
    return this.moveTaskToFolder(task, isDraft ? 'drafts' : 'tasks', parser);
  }

  /**
   * Permanently delete an archived task. As in upstream, only archived tasks can be deleted:
   * a task on the board must be archived first. The ID is no longer reserved, so the
   * dependencies and references other tasks and drafts hold to it are removed. A task that
   * other tasks name as their parent cannot be deleted.
   */
  async deleteTask(taskId: string, parser: BacklogParser): Promise<void> {
    const task = await this.getTaskOrThrow(taskId, parser);
    if (!isArchivedTask(task)) {
      throw new Error(`Task ${task.id} is not archived. Archive it before deleting it.`);
    }
    await this.assertSingleArchivedRecord(task, parser);
    const corpus = await this.getLinkCorpus(parser);
    const subtaskIds = corpus
      .filter((other) => other.parentTaskId && isLinkTo(other.parentTaskId, task.id, other.id))
      .map((other) => other.id);
    if (subtaskIds.length > 0) {
      throw new Error(
        `Task ${task.id} has subtasks (${subtaskIds.join(', ')}). Delete or reparent them first.`
      );
    }
    const cleanup = this.planVacatedLinkCleanup(task, corpus);
    this.applyVacatedLinkCleanup(task.id, cleanup, parser);
    fs.unlinkSync(task.filePath);
    parser.invalidateTaskCache(task.filePath);
  }

  /**
   * Refuse to restore or delete an archived ID that more than one archived file claims (for
   * example one in completed/ and one in archive/tasks/ from when IDs were reused): it is not
   * clear which file is meant. Upstream's `backlog doctor --fix` renumbers duplicates.
   */
  private async assertSingleArchivedRecord(task: Task, parser: BacklogParser): Promise<void> {
    // Scan the files themselves: the parser keeps one record per ID in each folder
    const backlogPath = parser.getBacklogPath();
    const files = this.listMarkdownFiles(
      ['tasks', 'drafts', ...ARCHIVED_TASK_FOLDERS].map((folder) => path.join(backlogPath, folder))
    );
    const claims = files.filter((filePath) => {
      const id =
        this.readFrontmatterId(filePath) ??
        path.basename(filePath).match(/^([a-z]+-\d+(?:\.\d+)*)/i)?.[1];
      return id !== undefined && taskIdsEqual(id, task.id);
    });
    if (claims.length > 1) {
      const names = claims.map((filePath) => path.relative(backlogPath, filePath));
      throw new Error(
        `More than one file claims ${task.id} (${names.join(', ')}). Rename or renumber one (upstream: backlog doctor --fix) and try again.`
      );
    }
  }

  private async getTaskOrThrow(taskId: string, parser: BacklogParser): Promise<Task> {
    const task = await parser.getTask(taskId);
    if (!task) {
      throw new Error(`Task ${taskId} not found`);
    }
    return task;
  }

  /** Like getTaskOrThrow, but refuses archived tasks: upstream treats them as read-only. */
  private async getEditableTask(taskId: string, parser: BacklogParser): Promise<Task> {
    const task = await this.getTaskOrThrow(taskId, parser);
    if (isArchivedTask(task)) {
      throw new Error(
        `Task ${task.id} is archived. Archived tasks are read-only; restore it to make changes.`
      );
    }
    return task;
  }

  /**
   * Promote a draft to a regular task: assigns new TASK-N ID, moves from drafts/ to tasks/,
   * and updates status to the config default (or 'To Do').
   */
  async promoteDraft(
    taskId: string,
    parser: BacklogParser,
    crossBranchIds?: string[],
    options: { asNewTask?: boolean } = {}
  ): Promise<string> {
    const task = await this.getEditableTask(taskId, parser);

    const backlogPath = parser.getBacklogPath();
    const destDir = path.join(backlogPath, 'tasks');

    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }

    // Generate a new task ID
    const config = await parser.getConfig();
    const taskPrefix = config.task_prefix || 'TASK';
    const zeroPadding = config.zero_padded_ids || 0;
    const nextId = this.getNextTaskId(backlogPath, taskPrefix, crossBranchIds);
    const paddedId = zeroPadding > 0 ? String(nextId).padStart(zeroPadding, '0') : String(nextId);
    const newTaskId = `${taskPrefix}-${paddedId}`.toUpperCase();
    const lowerPrefix = taskPrefix.toLowerCase();

    // Build new filename from task title
    const sanitizedTitle = (task.title || 'Untitled')
      .replace(/[^a-zA-Z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .substring(0, 50);
    const newFileName = `${lowerPrefix}-${paddedId} - ${sanitizedTitle}.md`;
    const destPath = path.join(destDir, newFileName);

    // Read the frontmatter before moving, so a draft that cannot be parsed stays put
    const { frontmatter, body, hasCRLF } = this.readFrontmatterForRewrite(task);
    if (fs.existsSync(destPath)) {
      throw new Error(`Cannot promote ${task.id}: ${newFileName} already exists in tasks/.`);
    }

    // Move draft file to tasks/ with new name
    fs.renameSync(task.filePath, destPath);
    parser.invalidateTaskCache(task.filePath);

    // Update frontmatter: new ID, status, and updated_date. A draft made only to hold a task
    // being created (the New Task panel) becomes a new task, which has no updated_date yet.
    frontmatter.id = newTaskId;
    frontmatter.status = config.default_status || 'To Do';
    if (options.asNewTask) {
      delete frontmatter.updated_date;
    } else {
      frontmatter.updated_date = nowTimestamp();
    }
    const updatedContent = restoreLineEndings(this.reconstructFile(frontmatter, body), hasCRLF);
    fs.writeFileSync(destPath, updatedContent, 'utf-8');
    parser.invalidateTaskCache(destPath);

    return newTaskId;
  }

  /**
   * Demote a task to a draft: assigns new DRAFT-N ID, moves from tasks/ to drafts/,
   * and sets status to "Draft". Mirrors upstream Backlog.md demote semantics: the task ID is
   * vacated, so the dependencies and references other records hold to it are removed.
   */
  async demoteTask(taskId: string, parser: BacklogParser): Promise<string> {
    const task = await this.getEditableTask(taskId, parser);

    const backlogPath = parser.getBacklogPath();
    const destDir = path.join(backlogPath, 'drafts');

    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }

    // Check every record that links to the vacated ID can be rewritten before moving
    // anything. This is the last async step, so the draft ID below is allocated and claimed
    // without a gap another operation could use.
    const cleanup = this.planVacatedLinkCleanup(task, await this.getLinkCorpus(parser));
    const { frontmatter, body, hasCRLF } = this.readFrontmatterForRewrite(task);

    // Generate a new draft ID
    const nextId = this.getNextDraftId(backlogPath);
    const newDraftId = `DRAFT-${nextId}`;

    // Build new filename from task title
    const sanitizedTitle = (task.title || 'Untitled')
      .replace(/[^a-zA-Z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .substring(0, 50);
    const newFileName = `draft-${nextId} - ${sanitizedTitle}.md`;
    const destPath = path.join(destDir, newFileName);
    if (fs.existsSync(destPath)) {
      throw new Error(`Cannot demote ${task.id}: ${newFileName} already exists in drafts/.`);
    }

    // Move task file to drafts/ with new name
    fs.renameSync(task.filePath, destPath);
    parser.invalidateTaskCache(task.filePath);

    // Update frontmatter: new ID, status Draft, updated_date, and no links to its old ID
    removeLinksTo(frontmatter, task.id, task.id);
    frontmatter.id = newDraftId;
    frontmatter.status = 'Draft';
    frontmatter.updated_date = nowTimestamp();
    const updatedContent = restoreLineEndings(this.reconstructFile(frontmatter, body), hasCRLF);
    fs.writeFileSync(destPath, updatedContent, 'utf-8');
    parser.invalidateTaskCache(destPath);

    this.applyVacatedLinkCleanup(task.id, cleanup, parser);

    return newDraftId;
  }

  /**
   * Move a task file to a folder (relative to the backlog root), keeping its file name
   */
  private async moveTaskToFolder(
    task: Task,
    destFolder: string,
    parser: BacklogParser
  ): Promise<string> {
    const destDir = path.join(parser.getBacklogPath(), destFolder);
    const destPath = path.join(destDir, path.basename(task.filePath));

    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }
    if (fs.existsSync(destPath)) {
      throw new Error(`Cannot move ${task.id}: ${destFolder}/${path.basename(destPath)} exists`);
    }

    fs.renameSync(task.filePath, destPath);
    parser.invalidateTaskCache(task.filePath);
    parser.invalidateTaskCache(destPath);

    return destPath;
  }

  /**
   * Every record that can hold a link to a task: tasks on the board, archived tasks
   * (including legacy completed/ and archived drafts), and drafts.
   */
  private async getLinkCorpus(parser: BacklogParser): Promise<Task[]> {
    const [active, archived, drafts] = await Promise.all([
      parser.getTasks(),
      parser.getArchivedTasks(),
      parser.getDrafts(),
    ]);
    return [...active, ...archived, ...drafts];
  }

  /**
   * Find the records whose dependencies or exact-ID references point at a vacated task ID
   * (demoted or deleted), so a later task given the same ID is not linked by accident.
   * Mirrors upstream's vacated-ID cleanup. Each record's frontmatter is checked up front, so
   * a record that cannot be rewritten stops the operation before anything moves.
   */
  private planVacatedLinkCleanup(vacated: Task, corpus: Task[]): Task[] {
    return corpus.filter((record) => {
      if (record.filePath === vacated.filePath || !fs.existsSync(record.filePath)) return false;
      const { frontmatter } = this.readFrontmatterForRewrite(record);
      if (!removeLinksTo(frontmatter, vacated.id, record.id)) return false;
      try {
        fs.accessSync(record.filePath, fs.constants.W_OK);
      } catch {
        throw new Error(
          `Cannot remove links to ${vacated.id}: ${record.id} (${path.basename(record.filePath)}) is not writable.`
        );
      }
      return true;
    });
  }

  /**
   * Remove the vacated links from each planned record in place (archived records stay
   * archived). Links are recomputed from each file as it is now and written in the same
   * synchronous step, so a concurrent edit or removal is never overwritten by a stale copy.
   */
  private applyVacatedLinkCleanup(vacatedId: string, records: Task[], parser: BacklogParser): void {
    for (const record of records) {
      if (!fs.existsSync(record.filePath)) continue;
      const { frontmatter, body, hasCRLF } = this.readFrontmatterForRewrite(record);
      if (!removeLinksTo(frontmatter, vacatedId, record.id)) continue;
      frontmatter.updated_date = nowTimestamp();
      const content = restoreLineEndings(this.reconstructFile(frontmatter, body), hasCRLF);
      fs.writeFileSync(record.filePath, content, 'utf-8');
      parser.invalidateTaskCache(record.filePath);
    }
  }

  /**
   * Update a task's status in its file
   */
  async updateTaskStatus(
    taskId: string,
    newStatus: TaskStatus,
    parser: BacklogParser
  ): Promise<void> {
    await this.updateTask(taskId, { status: newStatus }, parser);
  }

  /**
   * Update a task with partial changes
   * @param taskId - The ID of the task to update
   * @param updates - Partial task fields to update
   * @param parser - BacklogParser instance
   * @param expectedHash - Optional hash of the file content when it was loaded.
   *                       If provided, the update will fail with FileConflictError
   *                       if the file has been modified externally.
   */
  async updateTask(
    taskId: string,
    updates: Partial<Task>,
    parser: BacklogParser,
    expectedHash?: string
  ): Promise<void> {
    const task = await this.getEditableTask(taskId, parser);
    await this.writeTaskUpdates(task, updates, parser, expectedHash);
  }

  /**
   * Apply partial changes to a task file at its own path, without the archived-task guard.
   * Callers decide whether the task may be changed.
   */
  private async writeTaskUpdates(
    task: Task,
    updates: Partial<Task>,
    parser: BacklogParser,
    expectedHash?: string
  ): Promise<void> {
    const { rawContent, frontmatter, body, hasCRLF } = this.readFrontmatterForRewrite(task);

    // Conflict detection: if expectedHash is provided, verify file hasn't changed
    if (expectedHash) {
      const currentHash = computeContentHash(rawContent);
      if (currentHash !== expectedHash) {
        throw new FileConflictError('File has been modified externally', rawContent);
      }
    }

    const before = this.updatedDateComparable(frontmatter, body);

    // Apply updates to frontmatter
    if (updates.status !== undefined) {
      frontmatter.status = updates.status;
    }
    if (updates.priority !== undefined) {
      // Stored lowercased, as upstream; '' clears it (empty values are omitted on write).
      frontmatter.priority = normalizePriorityValue(updates.priority) ?? '';
    }
    if (updates.title !== undefined) {
      frontmatter.title = updates.title;
    }
    if (updates.labels !== undefined) {
      frontmatter.labels = updates.labels;
    }
    if (updates.milestone !== undefined) {
      frontmatter.milestone = updates.milestone;
    }
    if (updates.assignee !== undefined) {
      frontmatter.assignee = updates.assignee;
    }
    if (updates.dependencies !== undefined) {
      frontmatter.dependencies = updates.dependencies;
    }
    if (updates.references !== undefined) {
      frontmatter.references = updates.references;
    }
    if (updates.documentation !== undefined) {
      frontmatter.documentation = updates.documentation;
    }
    if (updates.modifiedFiles !== undefined) {
      frontmatter.modified_files = updates.modifiedFiles;
    }
    if (updates.type !== undefined) {
      frontmatter.type = updates.type;
    }
    if (updates.project !== undefined) {
      frontmatter.project = updates.project;
    }
    if (updates.dueDate !== undefined) {
      frontmatter.due_date = normalizeDueDate(updates.dueDate);
    }
    if (updates.reporter !== undefined) {
      frontmatter.reporter = updates.reporter;
    }
    if (updates.ordinal !== undefined) {
      frontmatter.ordinal = updates.ordinal;
    }

    // Handle body updates (description, AC, DoD are stored in body, not frontmatter).
    // Saving a section with what it already holds leaves the body as written, so it is not
    // counted as an edit: the same text (an editor opened and closed, even on an empty or
    // absent section), or a checklist with the same items.
    // The body is LF here (line endings are restored on write), so incoming text is too.
    let updatedBody = body;
    if (updates.description !== undefined) {
      const description = normalizeToLF(updates.description);
      if (sectionContent(description) !== this.sectionText(body, 'description')) {
        updatedBody = this.updateDescriptionInBody(updatedBody, description);
      }
    }
    for (const listType of ['acceptanceCriteria', 'definitionOfDone'] as const) {
      const raw = (updates as Record<string, unknown>)[listType];
      if (raw === undefined) continue;
      const content = normalizeToLF(String(raw));
      const range = this.findChecklistSectionRange(updatedBody, listType);
      const current = range ? updatedBody.slice(range.start, range.end) : '';
      if (isDeepStrictEqual(checklistItems(content), checklistItems(current))) continue;
      updatedBody = this.updateChecklistInBody(updatedBody, listType, content);
    }
    for (const sectionKey of [
      'implementationPlan',
      'implementationNotes',
      'finalSummary',
    ] as const) {
      if (updates[sectionKey] === undefined) continue;
      const content = normalizeToLF(updates[sectionKey]);
      if (sectionContent(content) === this.sectionText(body, sectionKey)) continue;
      updatedBody = this.updateStructuredSectionInBody(updatedBody, sectionKey, content);
    }

    // As upstream (v1.48+), updated_date marks real edits: a reorder that only moves the
    // ordinal, or an edit that changes nothing, keeps the stored value (or its absence).
    if (this.updatedDateComparable(frontmatter, updatedBody) !== before) {
      frontmatter.updated_date = nowTimestamp();
    }

    // Reconstruct the file, preserving original line endings
    const updatedContent = restoreLineEndings(
      this.reconstructFile(frontmatter, updatedBody),
      hasCRLF
    );
    if (updatedContent === rawContent) return;
    fs.writeFileSync(task.filePath, updatedContent, 'utf-8');
    parser.invalidateTaskCache(task.filePath);
  }

  /**
   * The task state that decides whether an edit bumps updated_date: the task fields upstream
   * owns, except the ordinal and updated_date itself, plus the body (upstream's
   * buildUpdatedDateComparableTask). Other metadata is opaque and left out.
   */
  private updatedDateComparable(frontmatter: FrontmatterData, body: string): string {
    const canonical = this.canonicalFrontmatter(frontmatter, 'task');
    const owned = BacklogWriter.FORMAT.task.order
      .filter((key) => key !== 'ordinal' && key !== 'updated_date')
      .map((key) => {
        // The parser falls back to a legacy `assignees` list when `assignee` is unset
        const value =
          key === 'assignee' ? canonical.assignee || frontmatter.assignees : canonical[key];
        return [key, BacklogWriter.TASK_LIST_FIELDS.has(key) ? listAsParsed(value) : value];
      });
    return JSON.stringify([owned, body]);
  }

  /**
   * Create a new task file
   * @param backlogPath - Path to the backlog directory
   * @param options - Task creation options
   * @param parser - Optional parser to read config for task_prefix
   */
  async createTask(
    backlogPath: string,
    options: CreateTaskOptions,
    parser?: BacklogParser,
    crossBranchIds?: string[]
  ): Promise<{ id: string; filePath: string }> {
    const tasksDir = path.join(backlogPath, 'tasks');

    // Ensure tasks directory exists
    if (!fs.existsSync(tasksDir)) {
      fs.mkdirSync(tasksDir, { recursive: true });
    }

    // Get config for prefix, padding, and defaults
    const config = parser ? await parser.getConfig() : {};
    const taskPrefix = config.task_prefix || 'TASK';
    const zeroPadding = config.zero_padded_ids || 0;

    // Generate next task ID (considering cross-branch IDs to avoid collisions)
    const nextId = this.getNextTaskId(backlogPath, taskPrefix, crossBranchIds);
    const paddedId = zeroPadding > 0 ? String(nextId).padStart(zeroPadding, '0') : String(nextId);
    const taskId = `${taskPrefix}-${paddedId}`.toUpperCase();
    const lowerPrefix = taskPrefix.toLowerCase();

    // Sanitize title for filename
    const sanitizedTitle = options.title
      .replace(/[^a-zA-Z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .substring(0, 50);
    const fileName = `${lowerPrefix}-${paddedId} - ${sanitizedTitle}.md`;
    const filePath = path.join(tasksDir, fileName);

    // Build frontmatter with config defaults
    const frontmatter: FrontmatterData = {
      id: taskId,
      title: options.title,
      status: options.status || config.default_status || 'To Do',
      priority: normalizePriorityValue(options.priority),
      labels: options.labels || [],
      milestone: options.milestone,
      assignee: options.assignee || defaultAssignees(config.default_assignee),
      reporter: config.default_reporter,
      dependencies: [],
      created_date: nowTimestamp(),
    };

    // Remove undefined values
    Object.keys(frontmatter).forEach((key) => {
      if (frontmatter[key] === undefined) {
        delete frontmatter[key];
      }
    });

    // Build body
    let body = '\n## Description\n\n';
    if (options.description) {
      body += `<!-- SECTION:DESCRIPTION:BEGIN -->\n${options.description}\n<!-- SECTION:DESCRIPTION:END -->\n`;
    } else {
      body += '<!-- SECTION:DESCRIPTION:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n';
    }
    body += '\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n<!-- AC:END -->\n';

    // Add Definition of Done from config defaults
    if (config.definition_of_done && config.definition_of_done.length > 0) {
      body += '\n## Definition of Done\n<!-- DOD:BEGIN -->\n';
      config.definition_of_done.forEach((item, index) => {
        body += `- [ ] #${index + 1} ${item}\n`;
      });
      body += '<!-- DOD:END -->\n';
    }

    // Build content
    const content = this.reconstructFile(frontmatter, body);
    fs.writeFileSync(filePath, content, 'utf-8');

    return { id: taskId, filePath };
  }

  /**
   * Create a new draft file in the drafts/ directory
   * @param backlogPath - Path to the backlog directory
   * @param parser - Optional parser to read config
   */
  async createDraft(
    backlogPath: string,
    parser?: BacklogParser
  ): Promise<{ id: string; filePath: string }> {
    const draftsDir = path.join(backlogPath, 'drafts');

    // Ensure drafts directory exists
    if (!fs.existsSync(draftsDir)) {
      fs.mkdirSync(draftsDir, { recursive: true });
    }

    // Finish async work before allocating, so concurrent calls never pick the same ID
    const config = parser ? await parser.getConfig() : {};

    // Generate next draft ID
    const nextId = this.getNextDraftId(backlogPath);
    const draftId = `DRAFT-${nextId}`;

    const fileName = `draft-${nextId} - Untitled.md`;
    const filePath = path.join(draftsDir, fileName);

    // Build frontmatter
    const today = nowTimestamp();
    const frontmatter: FrontmatterData = {
      id: draftId,
      title: 'Untitled',
      status: 'Draft',
      labels: [],
      assignee: defaultAssignees(config.default_assignee),
      dependencies: [],
      created_date: today,
    };

    // Build body
    const body =
      '\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n<!-- AC:END -->\n';

    // Build content; 'wx' refuses to replace an existing file
    const content = this.reconstructFile(frontmatter, body);
    fs.writeFileSync(filePath, content, { encoding: 'utf-8', flag: 'wx' });

    return { id: draftId, filePath };
  }

  /**
   * Get the next available draft ID number. Archived drafts (archive/drafts/, or
   * archive/tasks/ where older versions put them) keep their ID too, so an archived draft is
   * never shadowed by a new draft with the same ID.
   */
  private getNextDraftId(backlogPath: string): number {
    const files = this.listMarkdownFiles(
      ['drafts', 'archive/drafts', 'archive/tasks'].map((folder) => path.join(backlogPath, folder))
    );
    return BacklogWriter.maxIdNumber(this.listClaimedIds(files), /^draft-(\d+)/i) + 1;
  }

  /**
   * Create a subtask under a parent task.
   * Uses dot-notation IDs (e.g., TASK-2.1, TASK-2.2).
   * Scans existing tasks to find the next sub-number, handling gaps.
   */
  async createSubtask(
    parentTaskId: string,
    backlogPath: string,
    parser?: BacklogParser
  ): Promise<{ id: string; filePath: string }> {
    const tasksDir = path.join(backlogPath, 'tasks');

    if (!fs.existsSync(tasksDir)) {
      fs.mkdirSync(tasksDir, { recursive: true });
    }

    // Extract the numeric part from parent ID (e.g., "TASK-2" -> "2", "TASK-10" -> "10")
    const parentNumMatch = parentTaskId.match(/(\d+)$/);
    if (!parentNumMatch) {
      throw new Error(`Cannot extract numeric ID from parent: ${parentTaskId}`);
    }
    const parentNum = parentNumMatch[1];

    // Get task prefix from parent ID (e.g., "TASK-2" -> "TASK")
    const prefixMatch = parentTaskId.match(/^(.+)-\d+$/);
    const taskPrefix = prefixMatch ? prefixMatch[1] : 'TASK';
    const lowerPrefix = taskPrefix.toLowerCase();

    // Scan existing records for subtask numbering (prefix-N.M pattern). Archived subtasks
    // keep their IDs, so they count too.
    const subPattern = new RegExp(`^${lowerPrefix}-0*${Number(parentNum)}\\.(\\d+)`, 'i');
    const nextSubId = BacklogWriter.maxIdNumber(this.listTaskIdClaims(backlogPath), subPattern) + 1;

    const taskId = `${taskPrefix}-${parentNum}.${nextSubId}`.toUpperCase();
    const fileName = `${lowerPrefix}-${parentNum}.${nextSubId} - Untitled.md`;
    const filePath = path.join(tasksDir, fileName);

    // Get config defaults
    const config = parser ? await parser.getConfig() : {};

    const today = nowTimestamp();
    const frontmatter: FrontmatterData = {
      id: taskId,
      title: 'Untitled',
      status: config.default_status || 'To Do',
      labels: [],
      assignee: defaultAssignees(config.default_assignee),
      reporter: config.default_reporter,
      dependencies: [],
      parent_task_id: parentTaskId,
      created_date: today,
    };

    // Remove undefined values
    Object.keys(frontmatter).forEach((key) => {
      if (frontmatter[key] === undefined) {
        delete frontmatter[key];
      }
    });

    let body =
      '\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n<!-- AC:END -->\n';

    // Add Definition of Done from config defaults
    if (config.definition_of_done && config.definition_of_done.length > 0) {
      body += '\n## Definition of Done\n<!-- DOD:BEGIN -->\n';
      config.definition_of_done.forEach((item, index) => {
        body += `- [ ] #${index + 1} ${item}\n`;
      });
      body += '<!-- DOD:END -->\n';
    }

    const content = this.reconstructFile(frontmatter, body);
    fs.writeFileSync(filePath, content, 'utf-8');

    return { id: taskId, filePath };
  }

  /**
   * Get the next available task ID number. Records on the board, in the archive and in the
   * legacy completed/ folder all reserve their ID (by file name and by frontmatter id),
   * matching upstream allocation. Optionally scans cross-branch task IDs to avoid collisions.
   */
  private getNextTaskId(
    backlogPath: string,
    prefix: string = 'task',
    crossBranchIds: string[] = []
  ): number {
    const local = BacklogWriter.maxIdNumber(
      this.listTaskIdClaims(backlogPath),
      new RegExp(`^${prefix}-(\\d+)`, 'i')
    );
    const crossBranch = BacklogWriter.maxIdNumber(
      crossBranchIds,
      new RegExp(`^${prefix}-(\\d+)$`, 'i')
    );
    return Math.max(local, crossBranch) + 1;
  }

  /** Identities claimed by every record whose ID is reserved for tasks. */
  private listTaskIdClaims(backlogPath: string): string[] {
    return this.listClaimedIds(
      this.listMarkdownFiles(TASK_ID_FOLDERS.map((folder) => path.join(backlogPath, folder)))
    );
  }

  /** Markdown files directly inside each existing directory. */
  private listMarkdownFiles(dirs: string[]): string[] {
    return dirs.flatMap((dir) =>
      fs.existsSync(dir)
        ? fs
            .readdirSync(dir)
            .filter((name) => name.endsWith('.md'))
            .map((name) => path.join(dir, name))
        : []
    );
  }

  /**
   * The identities a set of record files claim: each file's name and the `id` in its
   * frontmatter. Upstream reserves both, so a renamed or hand-edited file never has its ID
   * handed out again.
   */
  private listClaimedIds(filePaths: string[]): string[] {
    const ids: string[] = [];
    for (const filePath of filePaths) {
      ids.push(path.basename(filePath));
      const frontmatterId = this.readFrontmatterId(filePath);
      if (frontmatterId) ids.push(frontmatterId);
    }
    return ids;
  }

  private readFrontmatterId(filePath: string): string | undefined {
    try {
      const content = normalizeToLF(String(fs.readFileSync(filePath, 'utf-8') ?? ''));
      const id = this.extractFrontmatter(content, 'read').frontmatter.id;
      return id === undefined || id === null ? undefined : String(id).trim();
    } catch {
      return undefined;
    }
  }

  /** The highest number captured by `pattern` across `ids` (0 when none match). */
  private static maxIdNumber(ids: readonly string[], pattern: RegExp): number {
    let max = 0;
    for (const id of ids) {
      const match = id.match(pattern);
      if (match) max = Math.max(max, Number.parseInt(match[1], 10));
    }
    return max;
  }

  private getNextMilestoneId(milestonesDir: string, archivedMilestonesDir: string): number {
    const ids = [
      ...this.extractMilestoneIdsFromDirectory(milestonesDir),
      ...this.extractMilestoneIdsFromDirectory(archivedMilestonesDir),
    ];
    if (ids.length === 0) {
      return 0;
    }
    return Math.max(...ids) + 1;
  }

  private extractMilestoneIdsFromDirectory(dirPath: string): number[] {
    if (!fs.existsSync(dirPath)) {
      return [];
    }

    const files = fs
      .readdirSync(dirPath)
      .filter(
        (file) => file.endsWith('.md') && /^m-\d+/i.test(file) && file.toLowerCase() !== 'readme.md'
      );

    const ids: number[] = [];
    for (const file of files) {
      const filePath = path.join(dirPath, file);
      let candidateId = '';

      try {
        const content = fs.readFileSync(filePath, 'utf-8');
        const { frontmatter } = this.extractFrontmatter(content, 'read');
        candidateId = String(frontmatter.id || '')
          .trim()
          .toLowerCase();
      } catch {
        // candidateId remains '' from initialization
      }

      if (!candidateId) {
        const fallback = file.match(/^(m-\d+)/i)?.[1];
        candidateId = String(fallback || '').toLowerCase();
      }

      const match = candidateId.match(/^m-(\d+)$/i);
      if (!match?.[1]) {
        continue;
      }
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        ids.push(parsed);
      }
    }

    return ids;
  }

  private buildMilestoneIdentifierKeys(value: string): Set<string> {
    const normalized = value.trim().toLowerCase();
    const keys = new Set<string>();
    if (!normalized) {
      return keys;
    }

    keys.add(normalized);

    if (/^\d+$/.test(normalized)) {
      const numeric = String(Number.parseInt(normalized, 10));
      keys.add(numeric);
      keys.add(`m-${numeric}`);
      return keys;
    }

    const idMatch = normalized.match(/^m-(\d+)$/);
    if (idMatch?.[1]) {
      const numeric = String(Number.parseInt(idMatch[1], 10));
      keys.add(numeric);
      keys.add(`m-${numeric}`);
    }

    return keys;
  }

  private sanitizeMilestoneTitle(title: string): string {
    const sanitized = title
      .replace(/[<>:"/\\|?*]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase()
      .slice(0, 50);
    return sanitized || 'milestone';
  }

  /**
   * A text section's sectionContent: everything between its markers, or, without markers,
   * from its heading to the next heading (the range the update helpers replace); '' when the
   * section is absent.
   */
  private sectionText(
    body: string,
    sectionKey: 'description' | 'implementationPlan' | 'implementationNotes' | 'finalSummary'
  ): string {
    const markerId =
      sectionKey === 'description'
        ? 'DESCRIPTION'
        : BacklogWriter.STRUCTURED_SECTIONS[sectionKey].markerId;
    const begin = `<!-- SECTION:${markerId}:BEGIN -->`;
    const beginIndex = body.indexOf(begin);
    const endIndex = body.indexOf(`<!-- SECTION:${markerId}:END -->`);
    if (beginIndex !== -1 && endIndex > beginIndex) {
      return sectionContent(body.slice(beginIndex + begin.length, endIndex));
    }
    // The same range the update's tier 2 replaces
    const section = BacklogWriter.findSection(
      body,
      sectionKey === 'description'
        ? SECTION_TITLES.description
        : BacklogWriter.STRUCTURED_SECTIONS[sectionKey].heading
    );
    return section ? sectionContent(body.slice(section.headingEnd, section.end)) : '';
  }

  /**
   * Update description content in the markdown body
   */
  private updateDescriptionInBody(body: string, newDescription: string): string {
    const beginMarker = '<!-- SECTION:DESCRIPTION:BEGIN -->';
    const endMarker = '<!-- SECTION:DESCRIPTION:END -->';

    const beginIndex = body.indexOf(beginMarker);
    const endIndex = body.indexOf(endMarker);

    if (beginIndex !== -1 && endIndex !== -1 && endIndex > beginIndex) {
      // Replace content between markers
      const before = body.substring(0, beginIndex + beginMarker.length);
      const after = body.substring(endIndex);
      return `${before}\n${newDescription}\n${after}`;
    }

    // No markers found - look for a real ## Description section (not one in a comment) and
    // add markers
    const section = BacklogWriter.findSection(body, SECTION_TITLES.description);
    if (section) {
      const before = body.substring(0, section.headingEnd);
      const after = body.substring(section.end);
      return `${before}\n\n${beginMarker}\n${newDescription}\n${endMarker}\n${after}`;
    }

    // No description section - add one after frontmatter
    return `\n## Description\n\n${beginMarker}\n${newDescription}\n${endMarker}\n${body}`;
  }

  /**
   * Update checklist content (AC or DoD) in the markdown body
   */
  private updateChecklistInBody(
    body: string,
    listType: 'acceptanceCriteria' | 'definitionOfDone',
    newContent: string
  ): string {
    const isAC = listType === 'acceptanceCriteria';
    const beginMarker = isAC ? '<!-- AC:BEGIN -->' : '<!-- DOD:BEGIN -->';
    const endMarker = isAC ? '<!-- AC:END -->' : '<!-- DOD:END -->';
    const sectionHeader = isAC ? '## Acceptance Criteria' : '## Definition of Done';

    const beginIndex = body.indexOf(beginMarker);
    const endIndex = body.indexOf(endMarker);

    if (beginIndex !== -1 && endIndex !== -1 && endIndex > beginIndex) {
      // Replace content between markers
      const before = body.substring(0, beginIndex + beginMarker.length);
      const after = body.substring(endIndex);
      return `${before}\n${newContent}\n${after}`;
    }

    // No markers found — look for a real section heading (not one in a comment) and add markers
    const section = BacklogWriter.findSection(
      body,
      isAC ? SECTION_TITLES.acceptanceCriteria : SECTION_TITLES.definitionOfDone
    );
    if (section) {
      const before = body.substring(0, section.headingEnd);
      const after = body.substring(section.end);
      return `${before}\n${beginMarker}\n${newContent}\n${endMarker}\n${after}`;
    }

    // No section header — append new section
    return `${body}\n${sectionHeader}\n${beginMarker}\n${newContent}\n${endMarker}\n`;
  }

  private static readonly STRUCTURED_SECTIONS: Record<
    string,
    { title: string; markerId: string; heading: RegExp; placement: SectionPlacement }
  > = {
    implementationPlan: {
      title: 'Implementation Plan',
      markerId: 'PLAN',
      heading: SECTION_TITLES.implementationPlan,
      placement: {
        anchors: [
          ['after', SECTION_TITLES.definitionOfDone],
          ['after', SECTION_TITLES.acceptanceCriteria],
          ['after', SECTION_TITLES.description],
        ],
        fallback: 'start',
      },
    },
    implementationNotes: {
      title: 'Implementation Notes',
      markerId: 'NOTES',
      heading: SECTION_TITLES.implementationNotes,
      placement: {
        anchors: [
          ['after', SECTION_TITLES.implementationPlan],
          ['after', SECTION_TITLES.definitionOfDone],
          ['after', SECTION_TITLES.acceptanceCriteria],
          ['before', SECTION_TITLES.comments],
          ['before', SECTION_TITLES.finalSummary],
        ],
        fallback: 'end',
      },
    },
    finalSummary: {
      title: 'Final Summary',
      markerId: 'FINAL_SUMMARY',
      heading: SECTION_TITLES.finalSummary,
      placement: {
        anchors: [
          ['after', SECTION_TITLES.comments],
          ['after', SECTION_TITLES.implementationNotes],
          ['after', SECTION_TITLES.implementationPlan],
          ['after', SECTION_TITLES.definitionOfDone],
          ['after', SECTION_TITLES.acceptanceCriteria],
        ],
        fallback: 'end',
      },
    },
  };

  /**
   * Update a structured section (Implementation Plan, Notes, Final Summary) in the markdown body.
   * Uses the same 3-tier fallback as updateDescriptionInBody:
   *  1. Markers exist → replace between them
   *  2. Header exists but no markers → add markers around existing content
   *  3. Nothing exists → append new section
   */
  private updateStructuredSectionInBody(
    body: string,
    sectionKey: string,
    newContent: string
  ): string {
    const config = BacklogWriter.STRUCTURED_SECTIONS[sectionKey];
    if (!config) return body;

    const beginMarker = `<!-- SECTION:${config.markerId}:BEGIN -->`;
    const endMarker = `<!-- SECTION:${config.markerId}:END -->`;

    const beginIndex = body.indexOf(beginMarker);
    const endIndex = body.indexOf(endMarker);

    if (beginIndex !== -1 && endIndex !== -1 && endIndex > beginIndex) {
      // Tier 1: Replace content between markers
      const before = body.substring(0, beginIndex + beginMarker.length);
      const after = body.substring(endIndex);
      return `${before}\n${newContent}\n${after}`;
    }

    // Tier 2: Header exists but no markers. Only a real section heading counts, not one
    // inside a comment, another marked body or a code fence.
    const section = BacklogWriter.findSection(body, config.heading);
    if (section) {
      const before = body.substring(0, section.headingEnd);
      const after = body.substring(section.end);
      return `${before}\n\n${beginMarker}\n${newContent}\n${endMarker}\n${after}`;
    }

    // Tier 3: Nothing exists — add the section where upstream puts it
    const block = `## ${config.title}\n\n${beginMarker}\n${newContent}\n${endMarker}`;
    return BacklogWriter.insertSection(body, config.placement, block);
  }

  /**
   * The body's `## ` sections, each running to the next heading. A heading inside a marked
   * block (`<!-- SECTION:...:BEGIN -->`, AC, DOD, COMMENTS) or a code fence is text. A marker
   * is a whole line, unindented, as upstream's sentinel scan reads it.
   */
  private static bodySections(body: string): Array<{ title: string; start: number; end: number }> {
    const sections: Array<{ title: string; start: number; end: number }> = [];
    const lines = body.split('\n');
    const inFence = createFenceTracker();
    let openBlock: string | null = null;
    let offset = 0;
    for (const [index, line] of lines.entries()) {
      const marker = line.trimEnd().match(BLOCK_MARKER_PATTERN);
      if (openBlock) {
        if (marker?.[2] === 'END' && marker[1] === openBlock) openBlock = null;
      } else if (inFence(line)) {
        // a heading or marker in a code example is text
      } else if (marker?.[2] === 'BEGIN' && hasEndMarker(lines, index, marker[1])) {
        openBlock = marker[1];
      } else if (/^ {0,3}## /.test(line)) {
        if (sections.length > 0) sections[sections.length - 1].end = offset;
        sections.push({ title: line.trim().slice(3).trim(), start: offset, end: body.length });
      }
      offset += line.length + 1;
    }
    return sections;
  }

  /**
   * The first real section whose title matches: where its heading line ends and where the next
   * section starts.
   */
  private static findSection(
    body: string,
    title: RegExp
  ): { start: number; headingEnd: number; end: number } | undefined {
    const section = BacklogWriter.bodySections(body).find((s) => title.test(s.title));
    if (!section) return undefined;
    const newline = body.indexOf('\n', section.start);
    return { ...section, headingEnd: newline === -1 ? body.length : newline };
  }

  /** Put a section block at its upstream place, one blank line on each side. */
  private static insertSection(body: string, placement: SectionPlacement, block: string): string {
    const sections = BacklogWriter.bodySections(body);
    let position = placement.fallback === 'start' ? 0 : body.length;
    for (const [side, title] of placement.anchors) {
      const anchor = sections.find((section) => title.test(section.title));
      if (anchor) {
        position = side === 'after' ? anchor.end : anchor.start;
        break;
      }
    }
    const before = body.slice(0, position).replace(/\s+$/, '');
    const after = body.slice(position).replace(/^\s+/, '');
    return `${before}\n\n${block}\n${after ? `\n${after}` : ''}`;
  }

  /**
   * Toggle a checklist item
   */
  async toggleChecklistItem(
    taskId: string,
    listType: 'acceptanceCriteria' | 'definitionOfDone',
    itemId: number,
    parser: BacklogParser
  ): Promise<void> {
    const task = await this.getEditableTask(taskId, parser);

    const rawContent = fs.readFileSync(task.filePath, 'utf-8');
    const hasCRLF = detectCRLF(rawContent);
    const content = normalizeToLF(rawContent);

    // Find and toggle the specific checklist item by its #id.
    // This is in the markdown body, not YAML, so regex is appropriate here.
    const regex = new RegExp(`^(- \\[)([ xX])(\\]\\s*#${itemId}\\s+.*)$`, 'gm');
    const toggle = (_match: string, prefix: string, check: string, suffix: string) =>
      `${prefix}${check === ' ' ? 'x' : ' '}${suffix}`;

    // Scope the replace to the targeted section so that, e.g., toggling Acceptance
    // Criteria #1 never flips Definition of Done #1 (both lists number from #1).
    const range = this.findChecklistSectionRange(content, listType);
    const toggled = range
      ? content.slice(0, range.start) +
        content.slice(range.start, range.end).replace(regex, toggle) +
        content.slice(range.end)
      : content.replace(regex, toggle);
    if (toggled === content) return;

    // Only the checkbox and the timestamp lines change, so the rest of the file stays as
    // written. A header whose dates can't be edited in place (a quoted key, an anchor, a
    // labeled `---yaml` delimiter...) is left exactly as it is: the checkbox still flips,
    // but updated_date is not stamped, rather than rewriting YAML the toggle doesn't own.
    const updated = this.stampUpdatedDate(toggled) ?? toggled;
    fs.writeFileSync(task.filePath, restoreLineEndings(updated, hasCRLF), 'utf-8');
    parser.invalidateTaskCache(task.filePath);
  }

  /**
   * A plain `key: value` frontmatter line. Groups: `key:`, the space after it, the value
   * (possibly empty), and any trailing comment with the space before it.
   */
  private static dateLine(key: string): RegExp {
    return new RegExp(
      `^(${key}:)([ \\t]*)('(?:[^']|'')*'|"(?:[^"\\\\]|\\\\.)*"|[^#\\n]*?)([ \\t]*#[^\\n]*)?$`,
      'm'
    );
  }

  /**
   * Set `updated_date` to now (and rewrite a legacy `created_date` as UTC) by editing just
   * those frontmatter lines, like upstream's upsertTaskUpdatedDate does for a raw save. Other
   * YAML, including comments and values the serializer would rewrite, is kept as written.
   * Returns null when the lines can't be edited safely (a quoted key, an anchor, a value on
   * several lines...): the edited header must read back as the original plus the new dates.
   */
  private stampUpdatedDate(content: string): string | null {
    const header = content.match(/^(\uFEFF?---[ \t]*\n)([\s\S]*?\n)?(---[ \t]*)(?=\n|$)/);
    if (!header) return null;
    const [whole, opening, original = '', closing] = header;
    // Only the date lines change, so metadata a full rewrite would refuse is fine here
    const before = this.loadFrontmatterYaml(original, 'read');
    if (!before) return null;

    let fields = original;
    const expected: FrontmatterData = { ...before, updated_date: nowTimestamp() };
    // Replace just the value, so a trailing `# comment` on the line stays
    const setValue = (key: string, value: string): boolean => {
      const line = BacklogWriter.dateLine(key);
      if (!line.test(fields)) return false;
      fields = fields.replace(
        line,
        (_m, name: string, space: string, _value: string, comment = '') =>
          `${name}${space || ' '}'${value}'${comment && !/^[ \t]/.test(comment) ? ' ' : ''}${comment}`
      );
      return true;
    };
    if (typeof before.created_date === 'string') {
      const normalized = normalizeStoredTimestamp(before.created_date);
      if (normalized !== before.created_date) {
        // The legacy value must be rewritten; without a plain line to edit, give up
        if (!setValue('created_date', normalized)) return null;
        expected.created_date = normalized;
      }
    }
    const stamp = `updated_date: '${expected.updated_date}'`;
    if (!setValue('updated_date', String(expected.updated_date))) {
      const created = BacklogWriter.dateLine('created_date');
      fields = created.test(fields)
        ? fields.replace(created, (line) => `${line}\n${stamp}`)
        : `${fields}${stamp}\n`;
    }

    if (!isDeepStrictEqual(this.loadFrontmatterYaml(fields, 'read'), expected)) return null;
    return opening + fields + closing + content.slice(whole.length);
  }

  /**
   * Locate the body range that holds a given checklist's items, so a toggle can be
   * scoped to that section. Mirrors updateChecklistInBody's boundary logic:
   *  1. Between the AC/DOD BEGIN/END markers when present
   *  2. Otherwise from the section header to the next "## " heading (legacy files)
   *  3. Returns null when neither is found (caller falls back to whole-document)
   */
  private findChecklistSectionRange(
    content: string,
    listType: 'acceptanceCriteria' | 'definitionOfDone'
  ): { start: number; end: number } | null {
    const isAC = listType === 'acceptanceCriteria';
    const beginMarker = isAC ? '<!-- AC:BEGIN -->' : '<!-- DOD:BEGIN -->';
    const endMarker = isAC ? '<!-- AC:END -->' : '<!-- DOD:END -->';

    const beginIndex = content.indexOf(beginMarker);
    const endIndex = content.indexOf(endMarker);
    if (beginIndex !== -1 && endIndex !== -1 && endIndex > beginIndex) {
      return { start: beginIndex + beginMarker.length, end: endIndex };
    }

    const section = BacklogWriter.findSection(
      content,
      isAC ? SECTION_TITLES.acceptanceCriteria : SECTION_TITLES.definitionOfDone
    );
    if (section) return { start: section.headingEnd, end: section.end };

    return null;
  }

  /**
   * Extract YAML frontmatter and body from file content
   */
  private extractFrontmatter(
    content: string,
    use: FrontmatterUse = 'task'
  ): {
    frontmatter: FrontmatterData;
    body: string;
    /** True when the file opens a frontmatter block that could not be read */
    unreadable?: boolean;
  } {
    const lines = content.split('\n');

    if (lines[0]?.trim() !== '---') {
      // No frontmatter, return empty object and full content as body
      return { frontmatter: {}, body: content };
    }

    // Find closing ---
    let endIndex = -1;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i]?.trim() === '---') {
        endIndex = i;
        break;
      }
    }

    if (endIndex === -1) {
      // Malformed frontmatter
      return { frontmatter: {}, body: content, unreadable: true };
    }

    const frontmatterYaml = lines.slice(1, endIndex).join('\n');
    const body = lines.slice(endIndex + 1).join('\n');
    const frontmatter = this.loadFrontmatterYaml(frontmatterYaml, use);
    return frontmatter
      ? { frontmatter, body }
      : { frontmatter: {}, body: content, unreadable: true };
  }

  /**
   * Read frontmatter YAML that will be written back, or null when it cannot be written back
   * unchanged. Valid YAML is read as is; only when that fails are bare @-values quoted the way
   * the parser does (`reporter: @alice` is not valid YAML), so files the parser reads can be
   * rewritten. Dates stay the strings written.
   */
  private loadFrontmatterYaml(
    source: string,
    use: FrontmatterUse = 'task'
  ): FrontmatterData | null {
    const schema = use === 'read' ? FRONTMATTER_SCHEMA : REWRITE_SCHEMA;
    for (const form of [source, quoteBareAtValues(source)]) {
      let frontmatter: FrontmatterData;
      try {
        frontmatter = (yaml.load(form, { schema }) as FrontmatterData) || {};
      } catch {
        continue; // Try the next form
      }
      if (use === 'read' || untagOwnedTimestamps(frontmatter, OWNED_DATE_FIELDS[use])) {
        return frontmatter;
      }
      return null;
    }
    return null;
  }

  /**
   * extractFrontmatter for a rewrite of record `id`: throws instead of returning empty
   * frontmatter when the file's frontmatter cannot be read (or written back unchanged), so a
   * rewrite never drops it.
   */
  private extractFrontmatterForRewrite(
    content: string,
    use: Exclude<FrontmatterUse, 'read'>,
    id: string,
    filePath: string
  ): { frontmatter: FrontmatterData; body: string } {
    const { frontmatter, body, unreadable } = this.extractFrontmatter(content, use);
    if (unreadable) {
      throw new Error(
        `Cannot rewrite ${id}: the frontmatter in ${path.basename(filePath)} could not be parsed. Fix the file and try again.`
      );
    }
    return { frontmatter, body };
  }

  /**
   * Read a task's frontmatter for a rewrite. Throws instead of returning empty frontmatter
   * when the file's frontmatter cannot be read, so a rewrite never drops it.
   */
  private readFrontmatterForRewrite(task: Pick<Task, 'id' | 'filePath'>): {
    rawContent: string;
    frontmatter: FrontmatterData;
    body: string;
    hasCRLF: boolean;
  } {
    const rawContent = fs.readFileSync(task.filePath, 'utf-8');
    const { frontmatter, body } = this.extractFrontmatterForRewrite(
      normalizeToLF(rawContent),
      'task',
      task.id,
      task.filePath
    );
    return { rawContent, frontmatter, body, hasCRLF: detectCRLF(rawContent) };
  }

  /**
   * How each record kind is written, as upstream v1.57.4's serializeTask, serializeDocument
   * and serializeDecision do it:
   * - `order`: frontmatter field order. Fields a kind does not own keep their place after these.
   * - `timestamps`: fields rewritten as explicit UTC on every save (upstream saveTask and
   *   saveDocument; updateDecisionFromInput for a decision's `date`).
   * - `blankLine`: only serializeTask puts a blank line between frontmatter and body.
   */
  private static readonly FORMAT: Record<
    RecordKind,
    { order: readonly string[]; timestamps: readonly string[]; blankLine: boolean }
  > = {
    task: {
      order: [
        'id',
        'title',
        'status',
        'assignee',
        'reporter',
        'created_date',
        'updated_date',
        'due_date',
        'labels',
        'milestone',
        'dependencies',
        'references',
        'documentation',
        'modified_files',
        'parent_task_id',
        'subtasks',
        'priority',
        'type',
        'project',
        'ordinal',
        'onStatusChange',
      ],
      timestamps: ['created_date', 'updated_date'],
      blankLine: true,
    },
    document: {
      order: ['id', 'title', 'type', 'created_date', 'updated_date', 'tags'],
      timestamps: ['created_date', 'updated_date'],
      blankLine: false,
    },
    decision: {
      order: ['id', 'title', 'date', 'status', 'updated_date', 'superseded_by'],
      timestamps: ['date', 'updated_date'],
      blankLine: false,
    },
    // Upstream's serializeMilestoneContent writes id and title, then a blank line
    milestone: { order: ['id', 'title'], timestamps: [], blankLine: true },
  };

  /** Task fields that hold a list; the parser reads a missing one as empty, a scalar as one item. */
  private static readonly TASK_LIST_FIELDS: ReadonlySet<string> = new Set([
    'assignee',
    'labels',
    'dependencies',
    'references',
    'documentation',
    'modified_files',
    'subtasks',
  ]);

  /** Fields whose empty-array/empty-string value should be omitted entirely. */
  private static readonly FRONTMATTER_OMIT_IF_EMPTY: ReadonlySet<string> = new Set([
    'reporter',
    'updated_date',
    'due_date',
    'milestone',
    'references',
    'documentation',
    'modified_files',
    'parent_task_id',
    'subtasks',
    'priority',
    'type',
    'project',
    'ordinal',
    'onStatusChange',
    'tags',
    'superseded_by',
  ]);

  /**
   * Reconstruct file from frontmatter and body using gray-matter to match
   * upstream Backlog.md byte-for-byte: single-quoted strings (only when needed),
   * block-style arrays, and consistently quoted dates, in the kind's FORMAT.
   *
   * Legacy timezone-less times are rewritten as explicit UTC; calendar dates stay dates.
   * js-yaml 4 would otherwise leave a legacy `2026-01-15 09:00` unquoted.
   */
  private reconstructFile(
    frontmatter: FrontmatterData,
    body: string,
    kind: RecordKind = 'task'
  ): string {
    const format = BacklogWriter.FORMAT[kind];
    const ordered = this.canonicalFrontmatter(frontmatter, kind);
    // Strip leading newlines — upstream trims rawContent on parse so
    // matter.stringify controls exactly one newline before the body. Without
    // this, any pre-existing blank line would compound with the post-process
    // regex to produce a double blank line.
    const trimmedBody = body.replace(/^\n+/, '');
    // Pass the body as file content: given a string, gray-matter would parse a body that
    // starts with a `---` horizontal rule as another frontmatter block.
    const serialized = matter.stringify({ content: trimmedBody }, ordered, YAML_ENGINE);
    if (!format.blankLine) return serialized;
    return serialized.replace(/^(---\n(?:.*\n)*?---)\n(?!$)/, '$1\n\n');
  }

  /**
   * Rebuild the frontmatter object as upstream would write it: canonical field order,
   * optional empty values dropped, legacy timestamps as explicit UTC, and a task's
   * `due_date` as a day (an invalid stored value is left as written).
   */
  private canonicalFrontmatter(
    frontmatter: FrontmatterData,
    kind: RecordKind = 'task'
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    const order = BacklogWriter.FORMAT[kind].order;
    const omitIfEmpty = BacklogWriter.FRONTMATTER_OMIT_IF_EMPTY;

    // Empty-value rules apply to the fields this kind owns; other metadata is kept as read
    const shouldSkip = (key: string, value: unknown): boolean => {
      if (value === undefined) return true;
      if (!order.includes(key)) return false;
      if (value === null) return true;
      if (!omitIfEmpty.has(key)) return false;
      if (typeof value === 'string' && value.trim() === '') return true;
      if (Array.isArray(value) && value.length === 0) return true;
      return false;
    };

    for (const key of order) {
      if (!(key in frontmatter)) continue;
      const value = frontmatter[key];
      if (shouldSkip(key, value)) continue;
      result[key] = value;
    }
    for (const key of Object.keys(frontmatter)) {
      if (order.includes(key)) continue;
      const value = frontmatter[key];
      if (shouldSkip(key, value)) continue;
      result[key] = value;
    }
    unshareQuotedLists(result);
    for (const key of BacklogWriter.FORMAT[kind].timestamps) {
      if (typeof result[key] === 'string') {
        result[key] = normalizeStoredTimestamp(result[key] as string);
      }
    }
    if (kind === 'task' && result.due_date !== undefined) {
      try {
        result.due_date = normalizeDueDate(result.due_date);
      } catch {
        // Keep an unreadable stored value as written
      }
    }
    return result;
  }

  /**
   * Get the next available document ID number. Archived documents keep their ID.
   */
  private getNextDocId(docsDir: string, archivedDocsDir: string): number {
    const files = [
      ...this.getMarkdownFilesRecursive(docsDir),
      ...this.getMarkdownFilesRecursive(archivedDocsDir),
    ];
    return BacklogWriter.maxIdNumber(this.listClaimedIds(files), /^doc-(\d+)/i) + 1;
  }

  /**
   * Get the next available decision ID number. Archived decisions keep their ID.
   */
  private getNextDecisionId(decisionsDir: string, archivedDecisionsDir: string): number {
    const files = this.listMarkdownFiles([decisionsDir, archivedDecisionsDir]);
    return BacklogWriter.maxIdNumber(this.listClaimedIds(files), /^decision-(\d+)/i) + 1;
  }

  private getMarkdownFilesRecursive(dirPath: string): string[] {
    const results: string[] = [];
    if (!fs.existsSync(dirPath)) return results;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        results.push(...this.getMarkdownFilesRecursive(fullPath));
      } else if (entry.name.endsWith('.md')) {
        results.push(fullPath);
      }
    }
    return results;
  }

  /**
   * Create a new document in backlog/docs/
   */
  async createDocument(
    backlogPath: string,
    title: string,
    options?: { type?: string; tags?: string[]; content?: string }
  ): Promise<{ id: string; filePath: string }> {
    const docsDir = path.join(backlogPath, 'docs');
    if (!fs.existsSync(docsDir)) {
      fs.mkdirSync(docsDir, { recursive: true });
    }

    const nextId = this.getNextDocId(docsDir, path.join(backlogPath, 'archive', 'docs'));
    const paddedId = String(nextId).padStart(3, '0');
    const docId = `doc-${paddedId}`;

    const sanitizedTitle = title
      .replace(/[^a-zA-Z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .substring(0, 50);
    const fileName = `${docId} - ${sanitizedTitle}.md`;
    const filePath = path.join(docsDir, fileName);

    const today = nowTimestamp();
    const frontmatter: FrontmatterData = {
      id: docId.toUpperCase(),
      title,
      type: options?.type || 'other',
      created_date: today,
    };
    if (options?.tags && options.tags.length > 0) {
      frontmatter['tags'] = options.tags;
    }

    const body = `\n${options?.content || ''}\n`;
    const content = this.reconstructFile(frontmatter, body, 'document');
    fs.writeFileSync(filePath, content, 'utf-8');

    return { id: docId.toUpperCase(), filePath };
  }

  /**
   * Update an existing document
   */
  async updateDocument(
    docId: string,
    updates: { title?: string; content?: string; type?: string; tags?: string[] },
    parser: BacklogParser
  ): Promise<void> {
    const doc = await parser.getDocument(docId);
    if (!doc) {
      throw new Error(`Document ${docId} not found`);
    }

    const rawContent = fs.readFileSync(doc.filePath, 'utf-8');
    const hasCRLF = detectCRLF(rawContent);
    const content = normalizeToLF(rawContent);
    const { frontmatter, body } = this.extractFrontmatterForRewrite(
      content,
      'document',
      doc.id,
      doc.filePath
    );

    if (updates.title !== undefined) frontmatter.title = updates.title;
    if (updates.type !== undefined) frontmatter.type = updates.type;
    if (updates.tags !== undefined) frontmatter['tags'] = updates.tags;
    frontmatter.updated_date = nowTimestamp();

    const updatedBody = updates.content !== undefined ? `\n${updates.content}\n` : body;
    const updatedContent = restoreLineEndings(
      this.reconstructFile(frontmatter, updatedBody, 'document'),
      hasCRLF
    );
    fs.writeFileSync(doc.filePath, updatedContent, 'utf-8');
  }

  /**
   * Delete a document
   */
  async deleteDocument(docId: string, parser: BacklogParser): Promise<void> {
    const doc = await parser.getDocument(docId);
    if (!doc) {
      throw new Error(`Document ${docId} not found`);
    }
    fs.unlinkSync(doc.filePath);
  }

  /**
   * Create a new decision in backlog/decisions/
   */
  async createDecision(
    backlogPath: string,
    title: string,
    options?: {
      status?: string;
      context?: string;
      decision?: string;
      consequences?: string;
      alternatives?: string;
    }
  ): Promise<{ id: string; filePath: string }> {
    const decisionsDir = path.join(backlogPath, 'decisions');
    if (!fs.existsSync(decisionsDir)) {
      fs.mkdirSync(decisionsDir, { recursive: true });
    }

    const nextId = this.getNextDecisionId(
      decisionsDir,
      path.join(backlogPath, 'archive', 'decisions')
    );
    const paddedId = String(nextId).padStart(3, '0');
    const decisionId = `decision-${paddedId}`;

    const sanitizedTitle = title
      .replace(/[^a-zA-Z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .substring(0, 50);
    const fileName = `${decisionId} - ${sanitizedTitle}.md`;
    const filePath = path.join(decisionsDir, fileName);

    const today = nowTimestamp();
    const frontmatter: FrontmatterData = {
      id: decisionId.toUpperCase(),
      title,
      ['date']: today,
      status: options?.status || 'proposed',
    };

    // Upstream refuses a section marker line in new text as it does on update
    for (const [name, text] of [
      ['Context', options?.context],
      ['Decision', options?.decision],
      ['Consequences', options?.consequences],
      ['Alternatives', options?.alternatives],
    ] as const) {
      BacklogWriter.assertNoDecisionMarkerLines(text && normalizeToLF(text), name);
    }

    // As upstream's serializeDecision (v1.56+): each body between section markers
    let body = '';
    for (const [title, text] of [
      ['Context', options?.context],
      ['Decision', options?.decision],
      ['Consequences', options?.consequences],
      ['Alternatives', options?.alternatives],
    ] as const) {
      body += `\n${BacklogWriter.decisionSectionBlock(title, BacklogWriter.decisionText(text ?? ''))}\n`;
    }

    const content = this.reconstructFile(frontmatter, body, 'decision');
    fs.writeFileSync(filePath, content, 'utf-8');

    return { id: decisionId.toUpperCase(), filePath };
  }

  /** A decision section as upstream writes it: heading, then the body between markers. */
  /**
   * The decision's Context, Decision, Consequences and Alternatives sections: where each body
   * starts and ends, and whether it is marked (its BEGIN marker follows the heading and blank
   * lines only, with a matching END, as upstream's findSentinelBlocks).
   */
  private static decisionSectionRanges(
    body: string
  ): Array<{ name: string; bodyStart: number; bodyEnd: number; marked: boolean }> {
    const ranges: Array<{ name: string; bodyStart: number; bodyEnd: number; marked: boolean }> = [];
    for (const section of BacklogWriter.bodySections(body)) {
      const name = DECISION_SECTION_NAMES.find(
        (n) => n.toLowerCase() === section.title.toLowerCase()
      );
      if (!name) continue;
      const newline = body.indexOf('\n', section.start);
      const bodyStart = newline === -1 ? body.length : newline + 1;
      const key = name.toUpperCase();
      const lines = body.slice(bodyStart, section.end).split('\n');
      let offset = bodyStart;
      let begin = -1;
      let marked: { bodyStart: number; bodyEnd: number } | undefined;
      for (const [index, line] of lines.entries()) {
        if (begin === -1) {
          if (line.trimEnd() === `<!-- SECTION:${key}:BEGIN -->`) begin = index;
          else if (line.trim() !== '') break;
          if (begin !== -1) {
            const markedStart = offset + line.length + 1;
            marked = { bodyStart: markedStart, bodyEnd: -1 };
          }
        } else if (line.trimEnd() === `<!-- SECTION:${key}:END -->`) {
          marked!.bodyEnd = offset;
          break;
        }
        offset += line.length + 1;
      }
      if (marked && marked.bodyEnd !== -1) {
        ranges.push({ name, ...marked, marked: true });
      } else {
        ranges.push({ name, bodyStart, bodyEnd: section.end, marked: false });
      }
    }
    return ranges;
  }

  /** A port of upstream v1.57.4's updateDecisionSections (src/markdown/structured-sections.ts). */
  private static updateDecisionSections(
    body: string,
    updates: Record<string, string | undefined>,
    decisionId: string
  ): string {
    const ranges = BacklogWriter.decisionSectionRanges(body);
    const seen = new Set<string>();
    for (const { name } of ranges) {
      // As upstream's assertUniqueDecisionSections: which of two sections is meant is unclear
      if (seen.has(name)) {
        throw new Error(
          `Decision ${decisionId} has more than one "## ${name}" section; keep one and try again`
        );
      }
      seen.add(name);
    }
    const terminated = (text: string) => (text && !text.endsWith('\n') ? `${text}\n` : text);
    const edits: Array<{ start: number; end: number; text: string }> = [];
    let appended = '';
    for (const name of DECISION_SECTION_NAMES) {
      const key = name.toUpperCase();
      const value = updates[name] === undefined ? undefined : normalizeToLF(updates[name]!);
      BacklogWriter.assertNoDecisionMarkerLines(value, name);
      const range = ranges.find((r) => r.name === name);
      const begin = `<!-- SECTION:${key}:BEGIN -->`;
      const end = `<!-- SECTION:${key}:END -->`;
      if (!range) {
        if (value !== undefined) {
          appended += `## ${name}\n\n${begin}\n${terminated(value)}${end}\n\n`;
        }
        continue;
      }
      if (range.marked) {
        if (value !== undefined) {
          edits.push({ start: range.bodyStart, end: range.bodyEnd, text: terminated(value) });
        }
        continue;
      }
      const existing = body.slice(range.bodyStart, range.bodyEnd);
      // Wrapping an existing marker line would give the text a new structural meaning
      BacklogWriter.assertNoDecisionMarkerLines(existing, name);
      const prefix = range.bodyStart > 0 && body[range.bodyStart - 1] !== '\n' ? '\n' : '';
      const suffix = range.bodyEnd === body.length && !body.endsWith('\n') ? '' : '\n';
      edits.push({
        start: range.bodyStart,
        end: range.bodyEnd,
        text: `${prefix}${begin}\n${terminated(value ?? existing)}${end}${suffix}`,
      });
    }
    let result = body;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
    }
    if (appended) {
      const gap = !result || result.endsWith('\n\n') ? '' : result.endsWith('\n') ? '\n' : '\n\n';
      result += `${gap}${appended}`;
    }
    return result;
  }

  /** Upstream refuses a section marker line in a decision body: indent it to keep it as text. */
  private static assertNoDecisionMarkerLines(value: string | undefined, name: string): void {
    if (!value) return;
    for (const line of value.split('\n')) {
      const trimmed = line.trimEnd();
      if (/^<!-- SECTION:[A-Z][A-Z0-9_]*:(BEGIN|END) -->$/.test(trimmed)) {
        throw new Error(
          `${name} content cannot contain the reserved marker line "${trimmed}". Indent it with a space to include it as literal text.`
        );
      }
    }
  }

  /** Section text as written: blank lines around it dropped, leading indentation kept. */
  private static decisionText(text: string): string {
    return normalizeToLF(text)
      .replace(/^(?:[ \t]*\n)+/, '')
      .trimEnd();
  }

  private static decisionSectionBlock(title: string, text: string): string {
    const key = title.toUpperCase();
    const body = text ? `${text}\n` : '';
    return `## ${title}\n\n<!-- SECTION:${key}:BEGIN -->\n${body}<!-- SECTION:${key}:END -->`;
  }

  /**
   * Update an existing decision
   */
  async updateDecision(
    decisionId: string,
    updates: {
      title?: string;
      status?: string;
      context?: string;
      decision?: string;
      consequences?: string;
      alternatives?: string;
    },
    parser: BacklogParser
  ): Promise<void> {
    const dec = await parser.getDecision(decisionId);
    if (!dec) {
      throw new Error(`Decision ${decisionId} not found`);
    }

    const rawContent = fs.readFileSync(dec.filePath, 'utf-8');
    const hasCRLF = detectCRLF(rawContent);
    const content = normalizeToLF(rawContent);
    const { frontmatter, body } = this.extractFrontmatterForRewrite(
      content,
      'decision',
      dec.id,
      dec.filePath
    );

    const { title: originalTitle, status: originalStatus } = frontmatter;
    if (updates.title !== undefined) frontmatter.title = updates.title;
    if (updates.status !== undefined) frontmatter.status = updates.status;

    // Update sections in body
    let updatedBody = body;
    // As upstream's serializeDecision, a body equal to the one read back is not an edit: the
    // stored markdown stays as written (the parser trims it) and updated_date is kept
    const changedOnly = (value: string | undefined, current: string | undefined) =>
      value === undefined || value === (current ?? '') ? undefined : value;
    const sections: Record<string, string | undefined> = {
      Context: changedOnly(updates.context, dec.context),
      Decision: changedOnly(updates.decision, dec.decision),
      Consequences: changedOnly(updates.consequences, dec.consequences),
      Alternatives: changedOnly(updates.alternatives, dec.alternatives),
    };

    // As upstream's updateDecisionSections: a marked body (v1.56+) is replaced between its
    // markers; every unmarked section is wrapped in markers when the decision is written, edited
    // or not, keeping its text byte-for-byte. A write that changes nothing leaves the file as is.
    const metadataChanged =
      frontmatter.title !== originalTitle || frontmatter.status !== originalStatus;
    if (metadataChanged || Object.values(sections).some((value) => value !== undefined)) {
      updatedBody = BacklogWriter.updateDecisionSections(body, sections, decisionId);
    }

    // As upstream, updated_date marks an edit that changes the decision
    const changed =
      updatedBody !== body ||
      frontmatter.title !== originalTitle ||
      frontmatter.status !== originalStatus;
    if (changed) frontmatter.updated_date = nowTimestamp();
    const updatedContent = restoreLineEndings(
      this.reconstructFile(frontmatter, updatedBody, 'decision'),
      hasCRLF
    );
    fs.writeFileSync(dec.filePath, updatedContent, 'utf-8');
  }

  /**
   * Delete a decision
   */
  async deleteDecision(decisionId: string, parser: BacklogParser): Promise<void> {
    const dec = await parser.getDecision(decisionId);
    if (!dec) {
      throw new Error(`Decision ${decisionId} not found`);
    }
    fs.unlinkSync(dec.filePath);
  }
}
