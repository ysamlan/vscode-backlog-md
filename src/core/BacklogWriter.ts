import { checkStorage, localPath } from './storagePaths';
import { taskLinks, type RecordCatalog } from './recordLinks';
import { newDecision, editDecision } from './modernDecisions';
import { createRecord, editRecord, recordKey } from './contentRecords';
import {
  documentSource,
  documentLockKey,
  editDocument,
  newDocument,
  type DocumentChanges,
} from './modernDocuments';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as yaml from 'js-yaml';
import matter from 'gray-matter';
import {
  canonicalTaskId,
  effectiveStatuses,
  isArchivedTask,
  isReadOnlyTask,
  Milestone,
  Task,
  taskIdPrefix,
  taskIdsEqual,
  questionOwner,
  TaskPriority,
  TaskStatus,
} from './types';
import { ProjectFormat, ownerOf } from './projectFormat';
import { GitBranchService } from './GitBranchService';
import { changeMembership, verifyBytes, verifyRecord, type DeletionOptions } from './taskLifecycle';
import { reviewChange, type CheckChange, type ConfirmChange } from './taskConfirmation';
import { newRecordPath, nextDraft, retarget, vacateId } from './taskMoves';
import { TaskLocks, publishTask } from './taskLocks';
import { nextTaskId, refreshTaskRefs, reserveTasks } from './taskAllocation';
import { boardHistory, readFieldTimes, recordTaskEdit, type TaskState } from './taskHistory';
import { parseQuestionsSection, postToQuestions, type QuestionPost } from './taskQuestions';
import { normalizePriorityValue } from './priorityConfig';
import { ARCHIVED_TASK_FOLDERS, BacklogParser } from './BacklogParser';
import { formatUtcTimestamp, normalizeDueDate, normalizeStoredTimestamp } from './utcTimestamp';
import { FRONTMATTER_SCHEMA, REWRITE_SCHEMA, untagOwnedTimestamps } from './frontmatterSchema';
import { isDeepStrictEqual } from 'util';
import {
  bodyStart,
  scanBody,
  checklistItemLines,
  checklistSection,
  type ChecklistSection,
  CHECKLIST_KEYS,
  DECISION_KEY_LIST,
  type DecisionKey,
  decisionSectionRanges,
  type BodySection,
  findSection,
  findQuestionSection,
  keepsLegacyText,
  legacySectionHeading,
  milestoneDescription,
  milestoneDescriptionRange,
  milestoneHeadingLine,
  hasChecklistItemForm,
  invalidChecklistMark,
  parseChecklistLine,
  scanSections,
  sectionContent,
  sectionBodyRange,
  sectionHeading,
  sectionMarkers,
  sectionText,
  TEXT_KEYS,
  trailingEmptyTextSection,
  withoutForeignBlocks,
  type SectionKey,
} from './sectionScanner';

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
 * Where upstream's updateStructuredSections adds a missing section: the first anchor the body
 * has wins; with none, the section goes at `fallback`.
 */
interface SectionPlacement {
  anchors: Array<['after' | 'before', SectionKey]>;
  fallback: 'start' | 'end';
}

/**
 * Folders whose task files reserve a task ID: the board plus every archived task folder.
 * Upstream Backlog.md (v1.54+) never reuses the ID of an archived task. Drafts have their
 * own DRAFT-N namespace, so archive/drafts/ is not included.
 */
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

/** A checklist item as a view showed it, sent with a toggle */
export interface ShownChecklistItem {
  text: string;
  checked: boolean;
}

/** The item a toggle message says the view showed, when it says (older views send none) */
export function shownChecklistItem(message: {
  itemText?: string;
  itemChecked?: boolean;
}): ShownChecklistItem | undefined {
  const { itemText: text, itemChecked: checked } = message;
  return text === undefined || checked === undefined ? undefined : { text, checked };
}

/** A submitted checklist line as an item: a saved checklist is always marked. */
const submittedChecklistLine = (line: string) => parseChecklistLine(line, true);

/**
 * Submitted checklist text's items as the parser would read them once written (upstream's
 * model, which checklistItemsEqual compares): whether checked, and the text, in order. A saved
 * checklist is always marked, so a leading `#N ` is not text. An item's number is its position,
 * so a save that only renumbers a list (the editor numbers by position) leaves it as written.
 */
function checklistItems(text: string): Array<[boolean, string]> {
  return text.split('\n').flatMap((line) => {
    const item = submittedChecklistLine(line);
    return item ? [[item.checked, item.text] as [boolean, string]] : [];
  });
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
  acceptanceCriteria?: string[];
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  labels?: string[];
  milestone?: string;
  assignee?: string[];
}

/** A text editor's session on one section: the editor autosaves while it is open. */
export interface SectionEditSession {
  /** The text the session started from. */
  base: string;
  /** The text the session last wrote to the section, if it wrote any. */
  written?: string;
}

/** Options for updateTask. */
export interface TaskUpdateOptions {
  /** Original neighboring rows for a multi-card drop. Recheck on each attempt. */
  drop?: Array<{ original: Task; ordinal: number }>;
  /** The create panel holds the revision it last published, never an external edit. */
  ownedDraft?: Pick<Task, 'filePath' | 'fileRevision'>;
  /** The displayed version is evidence for explicit edits, never the file to serialize. */
  visible?: Task;
  /**
   * By field (description, implementationPlan, ...), the editing session a text section's
   * save comes from. While the section still holds what the session last wrote, the heading
   * safeguard checks the save against the session's base, as upstream's one Save checks
   * against the text it loaded; otherwise (the file changed under the editor) against the
   * file's text, as upstream does.
   */
  editSessions?: Readonly<Record<string, SectionEditSession>>;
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
export interface FrontmatterData {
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
  field_updated_at?: unknown;
  workflow_history?: unknown;
  ordinal?: number;
  [key: string]: unknown;
}

const TASK_2_ORDER = [
  'id',
  'title',
  'status',
  'assignee',
  'reporter',
  'created_date',
  'updated_date',
  'field_updated_at',
  'due_date',
  'labels',
  'milestone',
  'dependencies',
  'references',
  'documentation',
  'decisions',
  'modified_files',
  'parent_task_id',
  'subtasks',
  'priority',
  'type',
  'ordinal',
  'onStatusChange',
  'workflow_history',
];

interface TaskEditContext {
  stage?: Array<() => void>;
  checkChange?: CheckChange;
  ownedDraft?: TaskUpdateOptions['ownedDraft'];
  move?: (source: TaskEditSource) => void;
  displayed?: Task;
  verify: () => void;
  committed: string | null;
  statuses: string[];
}

interface TaskEditSource {
  rawContent: string;
  frontmatter: FrontmatterData;
  body: string;
}

/**
 * A milestone body with its description replaced: only the range the parser reads
 * (`milestoneDescriptionRange`, upstream's rule), so the text around it stays byte-for-byte.
 * With no Description section, one is appended (a `## ` line earlier in the body may be in a
 * code example). Returns the body unchanged when the description already reads as
 * `description`.
 */
function withMilestoneDescription(body: string, description: string): string {
  const text = normalizeToLF(description)
    .replace(/^(?:[\t ]*\n)+/, '')
    .trimEnd();
  const range = milestoneDescriptionRange(body);
  if (range && milestoneDescription(body) === text.trim()) {
    return body;
  }
  if (milestoneHeadingLine(text) !== -1) {
    throw new Error(
      'A milestone description cannot contain a line starting with "## ": it would read back as a new section'
    );
  }
  const content = text ? `\n${text}\n` : '';
  if (range) {
    return `${body.slice(0, range.start)}\n${content}${body.slice(range.end)}`;
  }
  // Keep the body's bytes: add only the line breaks needed for a blank line before the heading
  const gap = !body || body.endsWith('\n\n') ? '' : body.endsWith('\n') ? '\n' : '\n\n';
  return `${body || '\n'}${gap}## Description\n${content}`;
}

/** Validate before writing, even when a cached task predates an external edit. */
function questionBlock(body: string): string | undefined {
  const section = findQuestionSection(body);
  if (!section?.marked) return;
  parseQuestionsSection(body.slice(section.marked.bodyStart, section.marked.bodyEnd));
  return body.slice(section.start, section.end).trimEnd();
}

/** Creation APIs also accept a standalone backlog path. Guard it before creating directories. */
function checkCreate(backlogPath: string, parser?: BacklogParser): void {
  const format = parser?.format ?? new ProjectFormat(backlogPath);
  if (path.resolve(format.backlogPath) !== path.resolve(backlogPath)) {
    throw new Error('The selected backlog changed. Reopen the project before creating a record.');
  }
  format.assertLegacyWrite();
}

/**
 * Writes changes back to Backlog.md task files
 */
export class BacklogWriter {
  constructor(private readonly confirmChange?: ConfirmChange) {}
  /** Both explicit discard and cleanup of an empty create panel use this path. */
  discardDraft(filePath: string, parser: BacklogParser, expected?: Task): void | Promise<void> {
    if (path.dirname(path.resolve(filePath)) !== path.resolve(parser.getBacklogPath(), 'drafts')) {
      throw new Error('Only an active draft from this project can be discarded.');
    }
    if (expected?.fileRevision) {
      parser.format.taskEditFormat(filePath, '2.x');
      if (expected.filePath !== filePath) throw new Error('The draft changed before discard.');
      return vacateId(parser, expected, 'discard', this.moveCodec(), { expected }).then(
        () => undefined
      );
    }
    parser.format.assertLegacyWrite(filePath);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    parser.invalidateTaskCache(filePath);
  }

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
    checkCreate(backlogPath, parser);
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
    checkStorage(backlogPath, filePath);
    fs.writeFileSync(filePath, content, 'utf-8');

    return { id, name: normalizedTitle, description: milestoneDescription };
  }

  /**
   * Delete a milestone file from disk.
   */
  async deleteMilestone(milestoneId: string, parser: BacklogParser): Promise<void> {
    const milestones = await parser.getMilestones();
    parser.format.assertLegacyWrite();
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
    parser.format.assertLegacyWrite();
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
    parser.format.assertLegacyWrite();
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
    checkStorage(milestonesDir, filePath);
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
    checkStorage(milestonesDir, newFilePath);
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
    parser.format.assertLegacyWrite();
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
    checkStorage(milestonesDir, filePath);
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

    const updatedBody =
      updates.description === undefined
        ? body
        : withMilestoneDescription(body, updates.description);
    if (!updates.title && updatedBody === body) {
      return;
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
  async archiveTask(taskId: string, parser: BacklogParser, expected?: Task): Promise<string> {
    if (
      parser.format.taskEditFormat(undefined, expected?.fileRevision ? '2.x' : undefined) === '2.x'
    ) {
      return changeMembership(parser, taskId, 'archive', { expected }, (task) =>
        this.assertSingleArchivedRecord(task, parser)
      );
    }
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
  async restoreArchivedTask(
    taskId: string,
    parser: BacklogParser,
    expected?: Task
  ): Promise<string> {
    if (
      parser.format.taskEditFormat(undefined, expected?.fileRevision ? '2.x' : undefined) === '2.x'
    ) {
      return changeMembership(parser, taskId, 'restore', { expected }, (task) =>
        this.assertSingleArchivedRecord(task, parser)
      );
    }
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
  async deleteTask(
    taskId: string,
    parser: BacklogParser,
    options: DeletionOptions = {}
  ): Promise<void> {
    if (
      parser.format.taskEditFormat(
        undefined,
        options.expected?.fileRevision ? '2.x' : undefined
      ) === '2.x'
    ) {
      const selected = await this.getTaskOrThrow(taskId, parser);
      await vacateId(parser, selected, 'delete', this.moveCodec(), options);
      return;
    }
    const task = await this.getTaskOrThrow(taskId, parser);
    if (!isArchivedTask(task)) {
      throw new Error(`Task ${task.id} is not archived. Archive it before deleting it.`);
    }
    await this.assertSingleArchivedRecord(task, parser);
    const corpus = await this.getLinkCorpus(parser);
    parser.format.assertLegacyWrite(task.filePath);
    const subtaskIds = corpus
      .filter((other) => other.parentTaskId && isLinkTo(other.parentTaskId, task.id, other.id))
      .map((other) => other.id);
    if (subtaskIds.length > 0) {
      throw new Error(
        `Task ${task.id} has subtasks (${subtaskIds.join(', ')}). Delete or reparent them first.`
      );
    }
    const cleanup = this.planVacatedLinkCleanup(task, corpus, parser);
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

  private moveCodec() {
    return {
      read: (file: Pick<Task, 'id' | 'filePath'>) => this.readFrontmatterForRewrite(file),
      header: (raw: string) => this.extractFrontmatter(normalizeToLF(raw), 'read').frontmatter,
      write: ({ frontmatter, body, rawContent }: TaskEditSource) =>
        restoreLineEndings(
          this.serializeTaskEdit(frontmatter, body, normalizeToLF(rawContent)),
          detectCRLF(rawContent)
        ),
    };
  }

  private async convertTask(
    taskId: string,
    parser: BacklogParser,
    operation: 'promote' | 'demote',
    options: {
      expected?: Task;
      asNewTask?: boolean;
      updates?: Partial<Task>;
      hash?: string;
      edit?: TaskUpdateOptions;
      checkChange?: CheckChange;
    } = {}
  ): Promise<string> {
    const selected = await this.getEditableTask(taskId, parser);
    const { updates, expected } = options;
    if (updates?.project !== undefined) parser.format.assertLegacyWrite();
    return vacateId(
      parser,
      selected,
      operation,
      this.moveCodec(),
      { expected, refreshAssignee: updates?.assignee !== undefined },
      (task, view, id, config) => {
        const promote = operation === 'promote';
        if (!promote) this.checkVisibleFields(view, expected, { ...updates, status: 'Draft' });
        const statuses = [...effectiveStatuses(config.statuses)];
        const original = this.readFrontmatterForRewrite(task);
        const before = this.taskState(original.frontmatter, original.body);
        let edited: TaskEditSource = original;
        if (updates) {
          this.writeTaskUpdates(
            task,
            updates,
            parser,
            {
              statuses,
              committed: null,
              verify: () => {},
              move: (source) => {
                edited = source;
              },
            },
            options.hash,
            options.edit
          );
        }
        const data = edited.frontmatter;
        if (
          !data.title ||
          (data.workflow_history !== undefined && !Array.isArray(data.workflow_history))
        )
          throw new Error('Check the title and workflow history before moving this record.');
        data.id = id;
        retarget(data, task.id);
        if (promote) {
          if (task.parentTaskId) data.parent_task_id = task.parentTaskId;
          const requested = updates?.status;
          if (requested !== undefined) {
            const status = statuses.find((s) => s.toLowerCase() === requested.trim().toLowerCase());
            if (!status) throw new Error('Select a configured status before promoting.');
            data.status = status;
          } else if (!data.status || data.status.trim().toLowerCase() === 'draft') {
            data.status = config.default_status || 'To Do';
          }
        } else if (updates) data.status = 'Draft';
        if (options.asNewTask) delete data.updated_date;
        else if (updates) data.updated_date = nowTimestamp();
        const after = this.taskState(data, edited.body);
        options.checkChange?.({
          task,
          visible: view,
          id,
          statuses,
          ac: after.ac,
          status: promote ? after.status : undefined,
          assignee: updates?.assignee,
          proposal: updates,
        });
        data.workflow_history = boardHistory(
          data.workflow_history ?? [],
          promote ? after.status : 'Draft',
          promote ? undefined : view.status,
          promote ? undefined : { before, after }
        );
        return edited;
      }
    );
  }

  /**
   * Promote a draft to a regular task: assigns new TASK-N ID, moves from drafts/ to tasks/,
   * and updates status to the config default (or 'To Do').
   */
  async promoteDraft(
    taskId: string,
    parser: BacklogParser,
    crossBranchIds?: string[],
    options: { asNewTask?: boolean; expected?: Task } = {}
  ): Promise<string> {
    if (
      parser.format.taskEditFormat(
        undefined,
        options.expected?.fileRevision ? '2.x' : undefined
      ) === '2.x'
    )
      return reviewChange(parser, this.confirmChange, (checkChange) =>
        this.convertTask(taskId, parser, 'promote', { ...options, checkChange })
      );
    const task = await this.getEditableTask(taskId, parser);

    const backlogPath = parser.getBacklogPath();
    const destDir = path.join(backlogPath, 'tasks');

    // Generate a new task ID
    const config = await parser.getConfig();
    parser.format.assertLegacyWrite(task.filePath);
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }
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
  async demoteTask(taskId: string, parser: BacklogParser, expected?: Task): Promise<string> {
    if (
      parser.format.taskEditFormat(undefined, expected?.fileRevision ? '2.x' : undefined) === '2.x'
    )
      return this.convertTask(taskId, parser, 'demote', { expected });
    const task = await this.getEditableTask(taskId, parser);

    const backlogPath = parser.getBacklogPath();
    const destDir = path.join(backlogPath, 'drafts');

    // Check every record that links to the vacated ID can be rewritten before moving
    // anything. This is the last async step, so the draft ID below is allocated and claimed
    // without a gap another operation could use.
    const cleanup = this.planVacatedLinkCleanup(task, await this.getLinkCorpus(parser), parser);
    parser.format.assertLegacyWrite(task.filePath);
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }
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
    parser.format.assertLegacyWrite(task.filePath);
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
      parser.getHistoryTasks(),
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
  private planVacatedLinkCleanup(vacated: Task, corpus: Task[], parser: BacklogParser): Task[] {
    return corpus.filter((record) => {
      if (record.filePath === vacated.filePath || !fs.existsSync(record.filePath)) return false;
      const { frontmatter } = this.readFrontmatterForRewrite(record);
      if (!removeLinksTo(frontmatter, vacated.id, record.id)) return false;
      parser.format.assertLegacyWrite(record.filePath);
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
   * @param options - See TaskUpdateOptions.
   */
  async updateTask(
    taskId: string,
    updates: Partial<Task>,
    parser: BacklogParser,
    expectedHash?: string,
    options: TaskUpdateOptions = {}
  ): Promise<void | string> {
    if (updates.decisions !== undefined) throw new Error('Use the governing decision action.');
    const submit = (checkChange?: CheckChange) =>
      this.applyTaskUpdate(taskId, updates, parser, expectedHash, options, checkChange);
    if (
      (updates.status !== undefined || updates.assignee !== undefined) &&
      parser.format.taskEditFormat(undefined, options.visible?.fileRevision ? '2.x' : undefined) ===
        '2.x'
    )
      return reviewChange(parser, this.confirmChange, submit);
    return submit();
  }

  private async applyTaskUpdate(
    taskId: string,
    updates: Partial<Task>,
    parser: BacklogParser,
    expectedHash: string | undefined,
    options: TaskUpdateOptions,
    checkChange?: CheckChange
  ): Promise<void | string> {
    if (checkChange) parser.format.taskEditFormat(undefined, '2.x');
    if (updates.status !== undefined && checkChange) {
      const toDraft = updates.status.trim().toLowerCase() === 'draft';
      const fromDraft = /^draft-/i.test(taskId);
      if (toDraft !== fromDraft && options.drop)
        throw new Error('Cannot reorder other cards during draft conversion.');
      if (toDraft !== fromDraft)
        return this.convertTask(taskId, parser, toDraft ? 'demote' : 'promote', {
          expected: options.visible,
          updates,
          hash: expectedHash,
          edit: options,
          checkChange,
        });
    }
    return this.withTaskEdit(
      taskId,
      parser,
      updates,
      (task, context) => {
        if (context) context.checkChange = checkChange;
        if (checkChange && !context) throw new Error('Project format changed during confirmation.');
        const view = context?.displayed;
        this.checkVisibleFields(view, options.visible, updates);
        if (options.ownedDraft) {
          const owner = options.ownedDraft;
          if (
            !context ||
            !owner.fileRevision ||
            owner.filePath !== task.filePath ||
            task.folder !== 'drafts' ||
            task.fileRevision !== owner.fileRevision
          )
            throw new Error('This draft has been changed or replaced. Reopen it before saving.');
          context.ownedDraft = owner;
        }
        this.writeTaskUpdates(task, updates, parser, context, expectedHash, {
          ...options,
          visible: view ?? options.visible,
        });
      },
      options.drop
    );
  }

  private checkVisibleFields(
    view: Task | undefined,
    expected: Task | undefined,
    updates: Partial<Task>
  ) {
    if (view && expected) {
      if (isReadOnlyTask(expected) || expected.filePath !== view.filePath)
        throw new Error('The task source changed. Refresh before editing.');
      for (const field of ['status', 'assignee', 'labels'] as const) {
        if (updates[field] === undefined) continue;
        if (
          !isDeepStrictEqual(view[field], expected[field]) ||
          view.fieldUpdatedAt?.[field] !== expected.fieldUpdatedAt?.[field] ||
          !isDeepStrictEqual(view.fieldSources?.[field], expected.fieldSources?.[field])
        )
          throw new Error(
            'The displayed ' +
              (field === 'assignee' ? 'assignment' : field) +
              ' changed. Refresh before editing.'
          );
      }
    }
  }

  /** Read the latest questions under the existing 2.x lock. A simultaneous ask
   * can allocate the next number, but an answer must still refer to the
   * exact message the user saw. */
  async postQuestion(parser: BacklogParser, visible: Task, post: QuestionPost) {
    parser.format.taskEditFormat(undefined, '2.x');
    if (
      !visible.fileRevision ||
      isReadOnlyTask(visible) ||
      !['tasks', 'drafts'].includes(visible.folder ?? '')
    )
      throw new Error('Questions on this task are read-only.');
    await this.withTaskEdit(visible.id, parser, {}, (current, context) => {
      if (
        !context ||
        current.filePath !== visible.filePath ||
        current.folder !== visible.folder ||
        questionOwner(current) !== questionOwner(visible) ||
        current.id !== visible.id
      )
        throw new Error('This task changed. Reopen it before posting.');
      this.writeTaskUpdates(
        current,
        {},
        parser,
        context,
        undefined,
        { visible: context.displayed ?? visible },
        post
      );
    });
  }

  /** Apply one picker choice or remove exactly the displayed entry, never an
   * arbitrary replacement list from the webview. Recheck the catalog under lock. */
  async changeDecision(
    parser: BacklogParser,
    visible: Task,
    change: string | number,
    catalog: () => RecordCatalog,
    expectedFile?: string
  ) {
    parser.format.taskEditFormat(undefined, '2.x');
    if (
      !visible.fileRevision ||
      isReadOnlyTask(visible) ||
      visible.fieldSources?.content ||
      !['tasks', 'drafts'].includes(visible.folder ?? '')
    )
      throw new Error('Governing decisions are read-only.');
    await this.withTaskEdit(visible.id, parser, { decisions: [] }, (current, context) => {
      if (
        !context ||
        current.fileRevision !== visible.fileRevision ||
        current.filePath !== visible.filePath ||
        current.id !== visible.id ||
        current.folder !== visible.folder ||
        context.displayed?.fieldSources?.content ||
        !isDeepStrictEqual(current.decisions, visible.decisions)
      )
        throw new Error('The displayed task changed. Refresh before editing decisions.');
      const library = catalog();
      if (
        !library.projects.some(
          (p) => p.key === library.current && p.backlog === parser.getBacklogPath()
        )
      )
        throw new Error('The selected project changed. Reopen the task.');
      const decisions = [...(current.decisions ?? [])];
      if (typeof change === 'string') {
        const selected = taskLinks(current, library).choices.find((c) => c.value === change);
        if (!selected || (expectedFile && selected.file !== expectedFile))
          throw new Error('Decision unavailable or already linked. Refresh before retrying.');
        decisions.push(change);
      } else {
        if (!Number.isSafeInteger(change) || change < 0 || change >= decisions.length)
          throw new Error('Unknown decision entry.');
        decisions.splice(change, 1);
      }
      this.writeTaskUpdates(current, { decisions }, parser, context, undefined, {
        visible: context.displayed ?? visible,
      });
    });
  }

  private async withTaskEdit(
    taskId: string,
    parser: BacklogParser,
    updates: Partial<Task>,
    apply: (task: Task, context?: TaskEditContext) => void,
    drop: TaskUpdateOptions['drop'] = []
  ): Promise<void> {
    const format = parser.format.taskEditFormat();
    if (format === '1.x') return apply(await this.getEditableTask(taskId, parser));
    const config = await parser.getConfig();
    const locks = await TaskLocks.forProject(parser.getBacklogPath(), config);
    if (locks.usesGit && updates.assignee !== undefined && !/^draft-/i.test(taskId)) {
      try {
        await refreshTaskRefs(parser.getBacklogPath(), config, parser.trusted);
      } catch {
        throw new Error('Cannot verify the latest assignment. Check the origin remote and retry.');
      }
    }
    const task = await this.getEditableTask(taskId, parser);
    parser.format.taskEditFormat(task.filePath, format);
    if (
      updates.project !== undefined ||
      (updates.status !== undefined &&
        (task.folder === 'drafts') !== (updates.status.trim().toLowerCase() === 'draft'))
    ) {
      parser.format.assertLegacyWrite(task.filePath);
    }
    const neighbors = drop.map((entry) => entry.original);
    if (
      neighbors.some((other) => taskIdsEqual(other.id, task.id) || other.folder !== 'tasks') ||
      new Set(neighbors.map((t) => canonicalTaskId(t.id))).size !== neighbors.length
    )
      throw new Error('Invalid adjacent cards. Refresh the board.');
    const original = fs.readFileSync(task.filePath, 'utf8');
    const shared =
      updates.status !== undefined ||
      updates.assignee !== undefined ||
      updates.labels !== undefined;
    return locks.run(
      {
        fields: shared && task.folder !== 'drafts' ? [task.id, ...neighbors.map((t) => t.id)] : [],
        dependencies:
          updates.dependencies !== undefined ||
          updates.references !== undefined ||
          updates.decisions !== undefined,
        tasks: [task, ...neighbors],
      },
      async (verify) => {
        const committed =
          !locks.usesGit || task.folder === 'drafts'
            ? null
            : await new GitBranchService(path.dirname(task.filePath)).readFileFromBranch(
                'HEAD',
                './' + path.basename(task.filePath)
              );
        parser.invalidateTaskCache(task.filePath);
        const [current, displayed, rows] = await Promise.all([
          parser.getTask(taskId),
          task.folder === 'tasks' ? parser.getVisibleTask(taskId) : undefined,
          drop.length ? parser.getTasksWithCrossBranch() : [],
        ]);
        if (isReadOnlyTask(displayed))
          throw new Error(
            'Content from another branch is read-only. Switch to that checkout to edit it.'
          );
        const settings = await parser.getConfig();
        verify();
        if (task.folder === 'drafts') {
          const drafts = this.listMarkdownFiles([path.dirname(task.filePath)]);
          const matches = drafts.filter((file) => {
            const name = path.basename(file).match(/^draft-\d+(?:\.\d+)*/i)?.[0];
            const id = this.readFrontmatterId(file);
            return (name && taskIdsEqual(name, task.id)) || (id && taskIdsEqual(id, task.id));
          });
          if (matches.length !== 1 || matches[0] !== task.filePath)
            throw new Error('The draft ID is ambiguous. Run backlog doctor and retry.');
        }
        if (
          !current ||
          current.filePath !== task.filePath ||
          current.id !== task.id ||
          current.folder !== task.folder ||
          !isDeepStrictEqual(config, settings) ||
          !fs.existsSync(task.filePath)
        ) {
          throw new Error('The task or its project changed. Refresh and retry the edit.');
        }
        const latest = fs.readFileSync(task.filePath, 'utf8');
        if (original !== latest)
          throw new FileConflictError('File has been modified externally', latest);
        const statuses = [...effectiveStatuses(config.statuses)];
        for (const other of neighbors) {
          const row = rows.find((t) => t.id === other.id);
          if (
            !row ||
            isReadOnlyTask(row) ||
            row.status !== other.status ||
            row.ordinal !== other.ordinal
          )
            throw new Error('An adjacent task changed. Refresh the board.');
          verifyRecord(row, other);
          verifyBytes(row);
        }
        // Validate and serialize every neighboring row before publishing the
        // primary task. Retain each exact input for the final atomic replace.
        const stage: Array<() => void> = [];
        for (const { original: other, ordinal } of drop) {
          this.writeTaskUpdates(other, { ordinal }, parser, {
            committed: null,
            statuses,
            verify,
            stage,
          });
        }
        apply(current, { committed, displayed, statuses, verify });
        for (const publish of stage) publish();
      }
    );
  }

  /**
   * Apply partial changes to a task file at its own path, without the archived-task guard.
   * Callers decide whether the task may be changed.
   */
  private writeTaskUpdates(
    task: Task,
    updates: Partial<Task>,
    parser: BacklogParser,
    context: TaskEditContext | undefined,
    expectedHash?: string,
    { editSessions = {}, visible }: TaskUpdateOptions = {},
    post?: QuestionPost
  ): void {
    parser.format.taskEditFormat(task.filePath, context ? '2.x' : '1.x');
    const { rawContent, frontmatter, body, hasCRLF } = this.readFrontmatterForRewrite(task);
    const questions = questionBlock(body);

    // Conflict detection: if expectedHash is provided, verify file hasn't changed
    if (expectedHash) {
      const currentHash = computeContentHash(rawContent);
      if (currentHash !== expectedHash) {
        throw new FileConflictError('File has been modified externally', rawContent);
      }
    }

    const before = context ? undefined : this.updatedDateComparable(frontmatter, body);
    const original = { ...frontmatter };
    if (context) {
      for (const key of [
        'description',
        'implementationPlan',
        'implementationNotes',
        'finalSummary',
      ] as const) {
        const value = updates[key];
        if (
          value === undefined ||
          sectionContent(normalizeToLF(value)) === this.sectionText(body, key)
        )
          continue;
        const { begin, end } = sectionMarkers(key);
        if (
          value
            .trim()
            .split(/[\n\r\u2028\u2029]/)
            .some((line) => [begin, end].includes(line.trimEnd()))
        ) {
          throw new Error(
            `${sectionHeading(key)} content cannot contain a reserved marker line. Mention it inline instead.`
          );
        }
      }
    }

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
    if (updates.decisions !== undefined) {
      if (!context) throw new Error('Governing decisions require Backlog.md 2.x.');
      if (
        frontmatter.decisions !== undefined &&
        !isDeepStrictEqual(frontmatter.decisions, task.decisions)
      )
        throw new Error(
          'The decisions field contains unsupported entries. Check the Markdown before editing links.'
        );
      if (updates.decisions.length) frontmatter.decisions = updates.decisions;
      else delete frontmatter.decisions;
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
        updatedBody = this.updateDescriptionInBody(
          updatedBody,
          description,
          BacklogWriter.editSession(editSessions, 'description')
        );
      }
    }
    for (const listType of ['acceptanceCriteria', 'definitionOfDone'] as const) {
      const raw = (updates as Record<string, unknown>)[listType];
      if (raw === undefined) continue;
      const content = normalizeToLF(String(raw));
      BacklogWriter.assertSubmittedItemsRead(content, listType);
      if (isDeepStrictEqual(checklistItems(content), this.checklistShown(updatedBody, listType))) {
        continue;
      }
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
      updatedBody = this.updateStructuredSectionInBody(
        updatedBody,
        sectionKey,
        content,
        BacklogWriter.editSession(editSessions, sectionKey)
      );
    }

    if (post) updatedBody = postToQuestions(updatedBody, post);
    if (updatedBody !== body) {
      if (!post && questionBlock(updatedBody) !== questions)
        throw new Error('Cannot save because it would change Questions & answers.');
      this.checkSectionsReadBack(body, updatedBody, updates);
    }

    // A title read from a `# ` heading can end up inside a section the body edit marks (and so
    // stop being read): keep it in the frontmatter, where upstream always has it
    if (updatedBody !== body && !frontmatter.title && task.title && !context) {
      frontmatter.title = task.title;
    }

    if (context?.move) {
      context.move({ frontmatter, body: updatedBody, rawContent });
      return;
    }
    if (context) {
      this.saveTaskEdit(
        task,
        parser,
        context,
        { frontmatter: original, body, rawContent },
        frontmatter,
        updatedBody,
        updates,
        visible
      );
      return;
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

  private taskState(data: FrontmatterData, body: string): TaskState {
    const canonical = this.canonicalFrontmatter(data);
    const content = TASK_2_ORDER.filter(
      (key) =>
        ![
          'status',
          'assignee',
          'labels',
          'ordinal',
          'updated_date',
          'field_updated_at',
          'workflow_history',
        ].includes(key)
    ).map((key) => {
      const value = canonical[key];
      return BacklogWriter.TASK_LIST_FIELDS.has(key) || key === 'decisions'
        ? listAsParsed(value)
        : value;
    });
    return {
      status: String(data.status ?? 'To Do'),
      assignee: listAsParsed(data.assignee ?? data.assignees),
      labels: listAsParsed(data.labels),
      times: readFieldTimes(data.field_updated_at),
      content: JSON.stringify([content, body.trim()]),
      ac: this.checklistShown(body, 'acceptanceCriteria'),
      dod: this.checklistShown(body, 'definitionOfDone'),
    };
  }

  private saveTaskEdit(
    task: Task,
    parser: BacklogParser,
    context: TaskEditContext,
    { frontmatter: original, body, rawContent }: TaskEditSource,
    data: FrontmatterData,
    updatedBody: string,
    updates: Partial<Task>,
    visible?: Task
  ): void {
    if (
      !original.id ||
      !taskIdsEqual(original.id, task.id) ||
      !original.title ||
      (visible && !taskIdsEqual(visible.id, task.id))
    ) {
      throw new Error('Task identity or title changed. Check the file and reload before saving.');
    }
    const before = this.taskState(original, body);
    const after = this.taskState(data, updatedBody);
    const reviewed = context.checkChange?.({
      task,
      visible,
      id: task.id,
      statuses: context.statuses,
      ac: after.ac,
      status: updates.status,
      previous: visible?.status ?? before.status,
      assignee: updates.assignee,
      proposal: updates,
    });
    let manual;
    if (context.committed && normalizeToLF(context.committed) !== normalizeToLF(rawContent)) {
      const head = this.extractFrontmatter(normalizeToLF(context.committed), 'read');
      if (head.frontmatter.id && taskIdsEqual(head.frontmatter.id, task.id)) {
        manual = {
          committed: this.taskState(head.frontmatter, head.body),
          mtime: fs.statSync(task.filePath).mtime,
        };
      }
    }
    if (task.folder === 'drafts') {
      // A demoted task can retain its former status. The first draft edit sets
      // Draft but never touches the board's history or field clocks.
      if (isDeepStrictEqual(before, after) && original.ordinal === data.ordinal) return;
      data.status = 'Draft';
      data.updated_date = nowTimestamp();
    } else {
      const changed = recordTaskEdit(
        data,
        before,
        after,
        updates,
        visible,
        manual,
        reviewed?.takeOver
      );
      if (!changed && original.ordinal === data.ordinal) return;
    }
    const output = restoreLineEndings(
      this.serializeTaskEdit(data, updatedBody, normalizeToLF(rawContent)),
      detectCRLF(rawContent)
    );
    if (context.stage) {
      context.stage.push(() => {
        verifyBytes(task);
        publishTask(task.filePath, output, context.verify, rawContent);
        parser.invalidateTaskCache(task.filePath);
      });
      return;
    }
    publishTask(task.filePath, output, context.verify, rawContent);
    if (context.ownedDraft)
      context.ownedDraft.fileRevision = crypto.createHash('sha256').update(output).digest('hex');
    parser.invalidateTaskCache(task.filePath);
  }

  /** 2.0.5 writes checklist numbers inline and retains unknown fields as YAML source.
   * Reparse the result so an unusual key or a broken anchor cannot silently change it. */
  private serializeTaskEdit(data: FrontmatterData, body: string, source: string): string {
    const canonical = this.canonicalFrontmatter(data);
    canonical.assignee ??= listAsParsed(data.assignees);
    canonical.labels ??= [];
    canonical.dependencies ??= [];
    const owned: Record<string, unknown> = {};
    for (const key of TASK_2_ORDER) {
      const value = canonical[key];
      if (
        value === undefined ||
        (['decisions', 'workflow_history'].includes(key) && Array.isArray(value) && !value.length)
      )
        continue;
      owned[key] = value;
    }
    const extra = Object.keys(data).filter((key) => !TASK_2_ORDER.includes(key));
    let preserved = '';
    if (extra.length) {
      const header = source.split('\n---')[0].slice(4);
      let copy = false;
      let comments = '';
      for (const line of header.split('\n')) {
        if (line.startsWith('#')) {
          comments += line + '\n';
          continue;
        }
        const key = /^([^\s:][^:]*):(?:\s|$)/.exec(line)?.[1];
        if (key) copy = extra.includes(key.replace(/^(['"])(.*)\1$/, '$2'));
        if (copy) preserved += comments + line + '\n';
        comments = '';
      }
    }
    const result = '---\n' + yaml.dump(owned, { flowLevel: 3 }) + preserved + '---\n' + body;
    const parsed = this.extractFrontmatter(result);
    const expected = { ...owned, ...Object.fromEntries(extra.map((key) => [key, data[key]])) };
    if (
      parsed.unreadable ||
      !isDeepStrictEqual(parsed.frontmatter, expected) ||
      parsed.body !== body
    ) {
      throw new Error(
        'Cannot preserve task YAML. Check custom metadata and anchors before saving.'
      );
    }
    return result;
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

  private boardProject(backlogPath: string, parser?: BacklogParser): BacklogParser | undefined {
    const format = parser?.format ?? new ProjectFormat(backlogPath);
    if (format.resolve() !== '2.x') return;
    return parser ?? new BacklogParser(backlogPath, undefined, ownerOf(backlogPath));
  }

  /** Share reservations with promotion. Allocation and the exclusive file
   * creation must be covered by the same project-wide lock. */
  private async allocateBoardTask<T>(
    parser: BacklogParser,
    parentTaskId: string | undefined,
    create: (id: string, ordinal: number | undefined, verify: () => void, parent?: string) => T
  ): Promise<T> {
    const dir = parser.getBacklogPath();
    const config = await parser.getConfig();
    parser.format.taskEditFormat(undefined, '2.x');
    fs.mkdirSync(dir, { recursive: true });
    const locks = await TaskLocks.forProject(dir, config);
    if (locks.usesGit) await refreshTaskRefs(dir, config, parser.trusted);
    return locks.run({ allocate: true }, async (verify) => {
      const { ids, ordinal } = await reserveTasks(
        dir,
        config,
        locks.usesGit,
        (raw) => this.extractFrontmatter(normalizeToLF(raw), 'read').frontmatter
      );
      const parent = parentTaskId ? await parser.getTask(parentTaskId) : undefined;
      if (parentTaskId && (!parent || parent.folder !== 'tasks'))
        throw new Error('Select an unambiguous active parent before adding a subtask.');
      const id = nextTaskId(ids, config, parent?.id);
      if (!isDeepStrictEqual(config, await parser.getConfig()))
        throw new Error('Project settings changed. Try creating the task again.');
      parser.format.taskEditFormat(undefined, '2.x');
      verify();
      return create(id, ordinal, verify, parent?.id);
    });
  }

  private async createBoardTask(
    backlogPath: string,
    options: CreateTaskOptions,
    parser: BacklogParser,
    parentTaskId?: string
  ) {
    if (path.resolve(parser.getBacklogPath()) !== path.resolve(backlogPath))
      throw new Error('The selected backlog changed.');
    const config = await parser.getConfig();
    const title = options.title.trim();
    if (!title || /[\r\n]/.test(title)) throw new Error('Provide a single-line task title.');
    const status = options.status || config.default_status || effectiveStatuses(config.statuses)[0];
    if (status.trim().toLowerCase() === 'draft')
      throw new Error('Use the draft workflow to create a draft.');
    const description = normalizeToLF(options.description ?? '').trim();
    if (
      description
        .split(/[\n\r\u2028\u2029]/)
        .some((line) => /^<!-- SECTION:DESCRIPTION:(BEGIN|END) -->$/.test(line.trimEnd()))
    )
      throw new Error('Description contains a reserved marker line.');
    const criteria = options.acceptanceCriteria ?? [];
    if (criteria.some((text) => /[\r\n]/.test(text) || !text.trim()))
      throw new Error('Check the submitted acceptance criteria.');
    const done = config.definition_of_done ?? [];
    if (done.some((item) => /[\r\n]/.test(item)))
      throw new Error('Check the configured definition of done.');
    const body = [
      '',
      '## Description',
      '',
      '<!-- SECTION:DESCRIPTION:BEGIN -->',
      ...(description ? [description] : []),
      '<!-- SECTION:DESCRIPTION:END -->',
      '',
      '## Acceptance Criteria',
      '<!-- AC:BEGIN -->',
      ...criteria.map((text, i) => '- [ ] #' + (i + 1) + ' ' + text.trim()),
      '<!-- AC:END -->',
      ...(done.length
        ? [
            '',
            '## Definition of Done',
            '<!-- DOD:BEGIN -->',
            ...done.map((item, i) => `- [ ] #${i + 1} ${item}`),
            '<!-- DOD:END -->',
          ]
        : []),
      '',
    ].join('\n');
    return reviewChange(parser, this.confirmChange, (checkChange) =>
      this.allocateBoardTask(parser, parentTaskId, (id, ordinal, verify, parent) => {
        checkChange({
          id,
          statuses: effectiveStatuses(config.statuses),
          ac: this.checklistShown(body, 'acceptanceCriteria'),
          status,
          proposal: options,
        });
        const data: FrontmatterData = {
          id,
          title,
          status,
          assignee: options.assignee ?? defaultAssignees(config.default_assignee),
          reporter: config.default_reporter,
          created_date: nowTimestamp(),
          labels: options.labels ?? [],
          milestone: options.milestone,
          dependencies: [],
          parent_task_id: parent,
          priority: normalizePriorityValue(options.priority),
          ordinal,
          workflow_history: boardHistory([], status),
        };
        const text = this.serializeTaskEdit(data, body, '');
        const filePath = newRecordPath(backlogPath, id, title);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        publishTask(filePath, text, verify);
        parser.invalidateTaskCache(filePath);
        return { id, filePath };
      })
    );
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
    // Get config for prefix, padding, and defaults
    const project = this.boardProject(backlogPath, parser);
    if (project) return this.createBoardTask(backlogPath, options, project);
    const config = parser ? await parser.getConfig() : {};
    checkCreate(backlogPath, parser);
    const tasksDir = path.join(backlogPath, 'tasks');

    // Ensure tasks directory exists
    if (!fs.existsSync(tasksDir)) {
      fs.mkdirSync(tasksDir, { recursive: true });
    }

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
    checkStorage(backlogPath, filePath);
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
  ): Promise<{ id: string; filePath: string; fileRevision?: string }> {
    const project = this.boardProject(backlogPath, parser);
    if (project) {
      if (path.resolve(project.getBacklogPath()) !== path.resolve(backlogPath))
        throw new Error('The selected backlog changed.');
      const config = await project.getConfig();
      fs.mkdirSync(backlogPath, { recursive: true });
      const locks = await TaskLocks.forProject(backlogPath, config);
      return locks.run({ allocate: true }, async (verify) => {
        if (!isDeepStrictEqual(config, await project.getConfig()))
          throw new Error('Project settings changed.');
        project.format.taskEditFormat(undefined, '2.x');
        const id = nextDraft(backlogPath, config, (file) => this.readFrontmatterId(file));
        const filePath = newRecordPath(backlogPath, id, 'Untitled');
        const data = {
          id,
          title: 'Untitled',
          status: 'Draft',
          created_date: nowTimestamp(),
          assignee: defaultAssignees(config.default_assignee),
          reporter: config.default_reporter,
        };
        const body =
          '\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n<!-- AC:END -->\n';
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        const output = this.serializeTaskEdit(data, body, '');
        publishTask(filePath, output, verify);
        project.invalidateTaskCache(filePath);
        return {
          id,
          filePath,
          fileRevision: crypto.createHash('sha256').update(output).digest('hex'),
        };
      });
    }
    // Finish async work before allocating, so concurrent calls never pick the same ID
    const config = parser ? await parser.getConfig() : {};
    checkCreate(backlogPath, parser);
    const draftsDir = path.join(backlogPath, 'drafts');

    // Ensure drafts directory exists
    if (!fs.existsSync(draftsDir)) {
      fs.mkdirSync(draftsDir, { recursive: true });
    }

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
    checkStorage(backlogPath, filePath);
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
    const project = this.boardProject(backlogPath, parser);
    if (project)
      return this.createBoardTask(backlogPath, { title: 'Untitled' }, project, parentTaskId);
    // Get config defaults
    const config = parser ? await parser.getConfig() : {};
    checkCreate(backlogPath, parser);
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
    checkStorage(backlogPath, filePath);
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
            .filter((name) => name.endsWith('.md') && localPath(dir, name))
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
      if (!localPath(dirPath, filePath)) continue;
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
   * A text section's sectionContent: what the parser shows for it (between its markers, or,
   * without markers, from its heading to the next heading); '' when the section is absent.
   */
  /**
   * Refuse a body edit after which a section would not read back as sent, or (one not sent) as
   * it read before: nothing is written then. Upstream's reading lets an empty or repeated
   * heading take in the text after it, a known title end kept unmarked text, and a stray
   * checklist marker in kept text make a checklist ambiguous, so an edit or an added section
   * could hide text (upstream's writer would write it). An unsent text section that holds an
   * edited checklist (an empty one took in its heading) changes with it, as a toggle does.
   */
  private checkSectionsReadBack(before: string, after: string, updates: Partial<Task>): void {
    const refuse = (key: SectionKey) =>
      new Error(
        `Cannot save: ${sectionHeading(key)} would read back differently. Without section ` +
          'markers, an empty or repeated section heading takes in the text after it, and a ' +
          'known section title ends a section. Ask the user to put section markers around ' +
          'each section in the Markdown file, then retry.'
      );
    const raw = updates as Record<string, unknown>;
    // The checklists this edit changes (one sent unchanged is left as it was)
    const editedLists = (['acceptanceCriteria', 'definitionOfDone'] as const).filter(
      (key) =>
        raw[key] !== undefined &&
        !isDeepStrictEqual(
          this.checklistShown(before, key),
          checklistItems(normalizeToLF(String(raw[key])))
        )
    );
    for (const key of ['acceptanceCriteria', 'definitionOfDone'] as const) {
      const expected =
        raw[key] === undefined
          ? this.checklistShown(before, key)
          : checklistItems(normalizeToLF(String(raw[key])));
      if (!isDeepStrictEqual(this.checklistShown(after, key), expected)) throw refuse(key);
    }
    const beforeSections = scanSections(before);
    // The writer never edits comments: the ones shown stay as they are
    const comments = (body: string, sections: readonly BodySection[]) => {
      const marked = findSection(sections, 'comments')?.marked;
      return marked && body.slice(marked.bodyStart, marked.bodyEnd);
    };
    if (comments(before, beforeSections) !== comments(after, scanSections(after))) {
      throw refuse('comments');
    }
    for (const key of [
      'description',
      'implementationPlan',
      'implementationNotes',
      'finalSummary',
    ] as const) {
      const sent = updates[key];
      const expected =
        sent === undefined ? this.sectionText(before, key) : sectionContent(normalizeToLF(sent));
      if (this.sectionText(after, key) === expected) continue;
      const held = findSection(beforeSections, key);
      const holdsEditedList =
        sent === undefined &&
        held !== undefined &&
        editedLists.some((list) => {
          const inner = findSection(beforeSections, list);
          return inner !== undefined && inner.start > held.start && inner.start < held.end;
        });
      if (!holdsEditedList) throw refuse(key);
    }
  }

  private sectionText(
    body: string,
    sectionKey: 'description' | 'implementationPlan' | 'implementationNotes' | 'finalSummary'
  ): string {
    return sectionContent(sectionText(body, sectionKey) ?? '');
  }

  /** A text section's editing session, LF like the body (TaskUpdateOptions). */
  private static editSession(
    sessions: Readonly<Record<string, SectionEditSession>>,
    field: string
  ): SectionEditSession | undefined {
    if (!Object.hasOwn(sessions, field)) return undefined;
    const { base, written } = sessions[field];
    return {
      base: normalizeToLF(base),
      written: written === undefined ? undefined : normalizeToLF(written),
    };
  }

  /**
   * Put new text in the section the parser reads for `key` (the same scan finds it): between
   * its markers when it has them; in place of a legacy section's text, adding markers (after
   * `legacyGap`); or, with no such section, a new one made by `create` from the marked text.
   * `session`: the editing session the text comes from (TaskUpdateOptions).
   */
  private static replaceSectionText(
    body: string,
    key: SectionKey,
    text: string,
    legacyGap: string,
    create: (markedText: string) => string,
    session?: SectionEditSession
  ): string {
    const { begin, end } = sectionMarkers(key);
    // As upstream's assertUnambiguousChecklistSentinels: with stray checklist markers anywhere
    // in the body, a checklist written now would not read back as written
    const issue = scanBody(body).malformed.get(key);
    if (issue) {
      const detail =
        issue === 'unexpected-end'
          ? `found ${end} without a preceding ${begin}`
          : issue === 'repeated-begin'
            ? `found a second ${begin} before the matching ${end}`
            : `found ${begin} without a following ${end}`;
      throw new Error(`Malformed ${sectionHeading(key)} markers: ${detail}.`);
    }
    // As upstream's assertSectionInputHasNoMarkerLines: the section's own marker as a whole
    // line would close or nest its block on the next read. Upstream checks every line of the
    // text sections; a checklist keeps the other families' blocks it already holds (an
    // example), which pair whole inside it
    const checked = CHECKLIST_KEYS.has(key) ? withoutForeignBlocks(text, key) : text;
    const reserved = checked.split('\n').find((line) => [begin, end].includes(line.trimEnd()));
    if (reserved !== undefined) {
      throw new Error(
        `${sectionHeading(key)} content cannot contain the reserved marker line "${reserved.trimEnd()}". Indent it with a space to include it as literal text.`
      );
    }
    const section = findSection(scanSections(body), key);
    if (section?.marked) {
      const { beginEnd, bodyEnd } = section.marked;
      return `${body.slice(0, beginEnd)}\n${text}\n${body.slice(bodyEnd)}`;
    }
    if (section) {
      // As upstream's mustKeepLegacySection: a real `##` heading in an unmarked text section
      // may start a section of its own, so markers around the new text could swallow it
      const range = sectionBodyRange(body, section);
      const old = body.slice(range.start, range.end);
      // A legacy section can swallow real records after an unterminated code
      // fence. Without an explicit owner we cannot safely discard a marked pair.
      if (TEXT_KEYS.has(key)) {
        const pairs =
          /^<!-- (COMMENTS|SECTION:QUESTIONS):BEGIN -->[ \t]*$[\s\S]*?^<!-- \1:END -->[ \t]*$/gm;
        let offset = 0;
        for (const [block] of old.matchAll(pairs)) {
          const position = text.indexOf(block, offset);
          if (position < 0) {
            throw new Error(
              `Cannot replace ${sectionHeading(key)} while it contains ambiguous comment or question markers.`
            );
          }
          offset = position + block.length;
        }
      }
      // The blank lines before the next section stay
      const rest = `${/\n\s*$/.exec(old)?.[0] ?? '\n'}${body.slice(section.end)}`;
      const heading = TEXT_KEYS.has(key) ? legacySectionHeading(old) : undefined;
      if (heading !== undefined) {
        const title = sectionHeading(key);
        // While the section holds what an editing session last wrote, the session's saves are
        // checked against the text it started from, as upstream's one Save is: its autosaves
        // are not a new baseline, so a typo fix or an Escape back to the start is not refused.
        // Text someone else wrote is checked as upstream checks it
        const own =
          session !== undefined &&
          sectionContent(old) === sectionContent(session.written ?? session.base);
        if (!keepsLegacyText(text, own ? session.base : old)) {
          throw new Error(
            `Cannot replace ${title} without section markers: "${heading}" may be a separate section. ` +
              `Ask the user to put ${begin} after "## ${title}" and ${end} after the intended body in the Markdown file, then retry.`
          );
        }
        // The new text keeps the old: it stays unmarked, its end trimmed as upstream trims a
        // section's text (the blank lines before the next section are `rest`)
        return `${body.slice(0, section.headingEnd)}${legacyGap}${text.trimEnd()}${rest}`;
      }
      return `${body.slice(0, section.headingEnd)}${legacyGap}${begin}\n${text}\n${end}${rest}`;
    }
    return create(`${begin}\n${text}\n${end}`);
  }

  /** Update description content in the markdown body; a new section goes first. */
  private updateDescriptionInBody(
    body: string,
    newDescription: string,
    session?: SectionEditSession
  ): string {
    return BacklogWriter.replaceSectionText(
      body,
      'description',
      newDescription,
      '\n\n',
      (marked) => `\n## Description\n\n${marked}\n${body}`,
      session
    );
  }

  /** Update checklist content (AC or DoD) in the markdown body; a new section goes last. */
  private updateChecklistInBody(
    body: string,
    listType: 'acceptanceCriteria' | 'definitionOfDone',
    newContent: string
  ): string {
    const heading = `## ${sectionHeading(listType)}`;
    // Ambiguous markers give no section here; replaceSectionText refuses them
    const section = checklistSection(body, listType);
    if (section) BacklogWriter.assertValidChecklistMarks(body, listType, section);
    const merged = BacklogWriter.mergeChecklist(
      section ? body.slice(section.start, section.end) : '',
      newContent,
      listType,
      section?.marked ?? false
    );
    return BacklogWriter.replaceSectionText(body, listType, merged, '\n', (marked) => {
      const before = BacklogWriter.textBeforeAdded(body, body.length);
      return `${before ? `${before}\n\n` : '\n'}${heading}\n${marked}\n`;
    });
  }

  /**
   * A checklist's new text, as upstream's composeChecklistBody makes it: the submitted items
   * replace the existing ones in order, extra items go at the end, and every other line of the
   * section (prose, an example block) stays. The checklist editor sends only items; text with
   * anything else in it is the caller's whole section and replaces it as given. `marked`:
   * whether the existing section has its markers (the merged text is written with them).
   * Unlike upstream, a line its parser reads as text but its composer as an item (an indented
   * `  - [ ] x`) is kept: upstream's save drops it when the list has no item left for it.
   */
  private static mergeChecklist(
    existing: string,
    submitted: string,
    key: SectionKey,
    marked: boolean
  ): string {
    // Lines the editor sends for items, by their start (assertSubmittedItemsRead has refused
    // one that won't read back), so a save never falls back to replacing the section
    const isItem = hasChecklistItemForm;
    const submittedLines = submitted.split('\n').filter((line) => line.trim() !== '');
    if (!submittedLines.every(isItem)) return submitted;
    const itemStarts = new Set(checklistItemLines(existing, key, marked).map((item) => item.start));
    const lines: string[] = [];
    let offset = 0;
    for (const line of existing.split('\n')) {
      const start = offset;
      offset += line.length + 1;
      if (!itemStarts.has(start)) {
        lines.push(line);
        continue;
      }
      // A removed item's line goes
      const next = submittedLines.shift();
      if (next !== undefined) lines.push(next);
    }
    while (lines.length > 0 && lines[0].trim() === '') lines.shift();
    while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
    for (const item of submittedLines) {
      const last = lines[lines.length - 1];
      if (last !== undefined && last.trim() !== '' && !isItem(last)) lines.push('');
      lines.push(item);
    }
    return lines.join('\n');
  }

  private static readonly STRUCTURED_SECTIONS: Record<
    'implementationPlan' | 'implementationNotes' | 'finalSummary',
    { title: string; placement: SectionPlacement }
  > = {
    implementationPlan: {
      title: 'Implementation Plan',
      placement: {
        anchors: [
          ['after', 'definitionOfDone'],
          ['after', 'acceptanceCriteria'],
          ['after', 'description'],
        ],
        fallback: 'start',
      },
    },
    implementationNotes: {
      title: 'Implementation Notes',
      placement: {
        anchors: [
          ['after', 'implementationPlan'],
          ['after', 'definitionOfDone'],
          ['after', 'acceptanceCriteria'],
          ['before', 'comments'],
          ['before', 'finalSummary'],
        ],
        fallback: 'end',
      },
    },
    finalSummary: {
      title: 'Final Summary',
      placement: {
        anchors: [
          ['after', 'comments'],
          ['after', 'implementationNotes'],
          ['after', 'implementationPlan'],
          ['after', 'definitionOfDone'],
          ['after', 'acceptanceCriteria'],
        ],
        fallback: 'end',
      },
    },
  };

  /**
   * Update a structured section (Implementation Plan, Notes, Final Summary) in the markdown
   * body, as updateDescriptionInBody does; a new section goes where upstream puts it.
   */
  private updateStructuredSectionInBody(
    body: string,
    sectionKey: 'implementationPlan' | 'implementationNotes' | 'finalSummary',
    newContent: string,
    session?: SectionEditSession
  ): string {
    const config = BacklogWriter.STRUCTURED_SECTIONS[sectionKey];
    return BacklogWriter.replaceSectionText(
      body,
      sectionKey,
      newContent,
      '\n\n',
      (marked) =>
        BacklogWriter.insertSection(body, config.placement, `## ${config.title}\n\n${marked}`),
      session
    );
  }

  /** Put a section block at its upstream place, one blank line on each side. */
  private static insertSection(body: string, placement: SectionPlacement, block: string): string {
    const sections = scanSections(body);
    let position = placement.fallback === 'start' ? 0 : body.length;
    for (const [side, key] of placement.anchors) {
      const anchor = findSection(sections, key);
      if (anchor) {
        position = side === 'after' ? anchor.end : anchor.start;
        break;
      }
    }
    const before = BacklogWriter.textBeforeAdded(body, position);
    // Blank lines go; the next line keeps its indentation (an indented example stays one)
    const after = body
      .slice(position)
      .replace(/^(?:[\t ]*\n)+/, '')
      .replace(/^[\t ]+$/, '');
    return `${before}\n\n${block}\n${after ? `\n${after}` : ''}`;
  }

  /**
   * The body up to `position`, where a section is added, made safe to add it after
   * (closeEmptySection), without its trailing blank lines. The last line keeps its trailing
   * spaces (a checklist item's text is untrimmed, as upstream reads it), unless it ends the
   * body, which upstream reads trimmed (checklistSection).
   */
  private static textBeforeAdded(body: string, position: number): string {
    const upTo = body.slice(0, position);
    const text = BacklogWriter.closeEmptySection(upTo, body);
    const endsBody = text === upTo && body.slice(position).trim() === '';
    return text.replace(endsBody ? /\s+$/ : /(?:^|\n)\s*$/, '');
  }

  /**
   * `text` (`body` up to where a section is added) made safe to add a section after, when its
   * last line is the heading of an empty text section. Upstream reads such a section as taking
   * in the heading after it, which would hide the section added there; upstream's writer drops
   * empty sections. The section the parser shows for its key keeps its heading and gets an
   * empty pair of markers; a repeated empty heading, which marking would show in place of the
   * section read now, is dropped, as upstream drops it.
   */
  private static closeEmptySection(text: string, body = text): string {
    const empty = trailingEmptyTextSection(text, body);
    if (!empty) return text;
    if (!empty.shown) {
      // Blank lines go; an item's trailing spaces above the heading are its text
      const before = text.slice(0, empty.start).replace(/(?:^|\n)\s*$/, '');
      const rest = body.slice(text.length);
      return before ? BacklogWriter.closeEmptySection(`${before}\n`, `${before}\n${rest}`) : '';
    }
    const { begin, end } = sectionMarkers(empty.key);
    return `${text.trimEnd()}\n\n${begin}\n${end}\n`;
  }

  /**
   * Toggle a checklist item
   */
  async toggleChecklistItem(
    taskId: string,
    listType: 'acceptanceCriteria' | 'definitionOfDone',
    itemId: number,
    parser: BacklogParser,
    /** The item as the view showed it: when the item at that position now differs (the list
     *  changed on disk before the view refreshed), nothing is toggled */
    shown?: ShownChecklistItem
  ): Promise<void> {
    return this.withTaskEdit(taskId, parser, {}, (task, context) =>
      this.writeChecklistToggle(task, parser, context, listType, itemId, shown)
    );
  }

  private writeChecklistToggle(
    task: Task,
    parser: BacklogParser,
    context: TaskEditContext | undefined,
    listType: 'acceptanceCriteria' | 'definitionOfDone',
    itemId: number,
    shown?: ShownChecklistItem
  ): void {
    parser.format.taskEditFormat(task.filePath, context ? '2.x' : '1.x');
    const rawContent = fs.readFileSync(task.filePath, 'utf-8');
    const hasCRLF = detectCRLF(rawContent);
    const content = normalizeToLF(rawContent);

    // Scope the toggle to the targeted section so that, e.g., toggling Acceptance Criteria
    // item 1 never flips Definition of Done item 1. The body is scanned alone, from where the
    // parser splits it, so YAML is never scanned.
    const start = bodyStart(content);
    const body = content.slice(start);
    questionBlock(body);
    const bodyRange = checklistSection(body, listType);
    // No such checklist: nothing the UI showed to toggle
    if (!bodyRange) return;
    BacklogWriter.assertValidChecklistMarks(body, listType, bodyRange);
    const sectionStart = start + bodyRange.start;
    const section = content.slice(sectionStart, start + bodyRange.end);
    // The item at that position, as the parser shows it (upstream numbers items by position,
    // whatever #N they carry)
    const item = checklistItemLines(section, listType, bodyRange.marked)[itemId - 1];
    if (!item) return;
    if (shown && (item.text !== shown.text || item.checked !== shown.checked)) return;
    const at = sectionStart + item.checkAt;
    const toggled =
      content.slice(0, at) + (content[at] === ' ' ? 'x' : ' ') + content.slice(at + 1);

    if (context) {
      const original = this.extractFrontmatterForRewrite(content, 'task', task.id, task.filePath);
      this.saveTaskEdit(
        task,
        parser,
        context,
        { ...original, rawContent },
        { ...original.frontmatter },
        toggled.slice(start),
        {}
      );
      return;
    }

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
   * Refuse an edit of a checklist holding a row with an invalid check mark (`- [X] `), as
   * upstream's assertValidChecklistMarks does, with its message.
   */
  private static assertValidChecklistMarks(
    body: string,
    listType: 'acceptanceCriteria' | 'definitionOfDone',
    section: ChecklistSection
  ): void {
    const row = invalidChecklistMark(body, listType, section);
    if (row !== undefined) {
      throw new Error(
        `Invalid ${sectionHeading(listType)} checkbox mark in row "${row}". Use [ ] or [x].`
      );
    }
  }

  /**
   * Refuse items the checklist editor sends (text of item lines only) when one would not read
   * back as an item, such as one holding a pasted Unicode line separator (items are whole LF
   * lines): written, it would drop out of the list shown, and the read-back check can't see
   * it, since it is no item on either side. Text with anything else in it is a whole section.
   */
  private static assertSubmittedItemsRead(
    content: string,
    listType: 'acceptanceCriteria' | 'definitionOfDone'
  ): void {
    const lines = content.split('\n').filter((line) => line.trim() !== '');
    if (!lines.every(hasChecklistItemForm)) return;
    const unread = lines.find((line) => submittedChecklistLine(line) === undefined);
    if (unread !== undefined) {
      throw new Error(
        `Cannot save ${sectionHeading(listType)}: "${unread}" would not read back as an item ` +
          '(an item needs text, without line separator characters such as U+2028).'
      );
    }
  }

  /** The items the parser shows for a checklist in `body`, as checklistItems gives them. */
  private checklistShown(
    body: string,
    listType: 'acceptanceCriteria' | 'definitionOfDone'
  ): Array<[boolean, string]> {
    const range = checklistSection(body, listType);
    if (!range) return [];
    const text = body.slice(range.start, range.end);
    return checklistItemLines(text, listType, range.marked).map((item) => [
      item.checked,
      item.text,
    ]);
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
      } else if (entry.name.endsWith('.md') && localPath(dirPath, fullPath)) {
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
    options?: Omit<DocumentChanges, 'title'>,
    parser?: BacklogParser
  ): Promise<{ id: string; filePath: string }> {
    const project = this.boardProject(backlogPath, parser);
    if (project) {
      if (path.resolve(project.getBacklogPath()) !== path.resolve(backlogPath))
        throw new Error('The selected backlog changed.');
      return createRecord(
        project,
        'doc',
        title,
        (s) => documentSource(s).data.id,
        (id) => newDocument(id, title, options ?? {}, nowTimestamp())
      );
    }
    if (options?.labels !== undefined) throw new Error('Use tags for 1.x documents.');
    checkCreate(backlogPath, parser);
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
    checkStorage(backlogPath, filePath);
    fs.writeFileSync(filePath, content, 'utf-8');

    return { id: docId.toUpperCase(), filePath };
  }

  /**
   * Update an existing document
   */
  async updateDocument(
    docId: string,
    updates: DocumentChanges,
    parser: BacklogParser
  ): Promise<void> {
    if (parser.format.resolve() === '2.x') {
      return editRecord(
        parser,
        'document',
        () => parser.getDocument(docId, true),
        documentLockKey,
        (source, doc) => editDocument(source, doc, updates, nowTimestamp())
      );
    }
    if (updates.labels !== undefined) throw new Error('Use tags for 1.x documents.');
    const doc = await parser.getDocument(docId);
    parser.format.assertLegacyWrite();
    if (!doc) {
      throw new Error(`Document ${docId} not found`);
    }

    checkStorage(parser.getBacklogPath(), doc.filePath);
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
    parser.format.assertLegacyWrite();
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
    },
    parser?: BacklogParser
  ): Promise<{ id: string; filePath: string }> {
    const project = this.boardProject(backlogPath, parser);
    if (project) {
      if (path.resolve(project.getBacklogPath()) !== path.resolve(backlogPath))
        throw new Error('The selected backlog changed.');
      return createRecord(
        project,
        'decision',
        title,
        (s) => documentSource(s).data.id,
        (id, config) =>
          newDecision(
            id,
            title,
            options ?? {},
            config,
            nowTimestamp(),
            BacklogWriter.updateDecisionSections
          )
      );
    }
    checkCreate(backlogPath, parser);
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
    for (const key of DECISION_KEY_LIST) {
      body += `\n${BacklogWriter.decisionSectionBlock(key, BacklogWriter.decisionText(options?.[key] ?? ''))}\n`;
    }

    const content = this.reconstructFile(frontmatter, body, 'decision');
    checkStorage(backlogPath, filePath);
    fs.writeFileSync(filePath, content, 'utf-8');

    return { id: decisionId.toUpperCase(), filePath };
  }

  /** A port of upstream v1.57.4's updateDecisionSections (src/markdown/structured-sections.ts). */
  private static updateDecisionSections(
    body: string,
    updates: Partial<Record<DecisionKey, string>>,
    decisionId: string,
    newline = '\n'
  ): string {
    const ranges = decisionSectionRanges(body);
    const seen = new Set<DecisionKey>();
    for (const { key, bodyStart, bodyEnd } of ranges) {
      // mdast ends a line at a bare CR, the body lookup only at LF: upstream's writer would
      // write such an inverted range and corrupt the file
      if (bodyEnd < bodyStart) {
        throw new Error(
          `Decision ${decisionId}'s "## ${sectionHeading(key)}" section cannot be found reliably: its file mixes line endings (a bare CR). Use LF or CRLF line endings and try again`
        );
      }
      // As upstream's assertUniqueDecisionSections: which of two sections is meant is unclear
      if (seen.has(key)) {
        throw new Error(
          `Decision ${decisionId} has more than one "## ${sectionHeading(key)}" section; keep one and try again`
        );
      }
      seen.add(key);
    }
    const terminated = (text: string) => (text && !text.endsWith('\n') ? text + newline : text);
    const edits: Array<{ start: number; end: number; text: string }> = [];
    let appended = '';
    for (const key of DECISION_KEY_LIST) {
      const name = sectionHeading(key);
      const update = updates[key];
      const value =
        update === undefined ? undefined : normalizeToLF(update).replace(/\n/g, newline);
      BacklogWriter.assertNoDecisionMarkerLines(value, name);
      const range = ranges.find((r) => r.key === key);
      const { begin, end } = sectionMarkers(key);
      if (!range) {
        if (value !== undefined) {
          appended += `## ${name}${newline}${newline}${begin}${newline}${terminated(value)}${end}${newline}${newline}`;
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
      const prefix = range.bodyStart > 0 && body[range.bodyStart - 1] !== '\n' ? newline : '';
      const suffix = range.bodyEnd === body.length && !body.endsWith('\n') ? '' : newline;
      edits.push({
        start: range.bodyStart,
        end: range.bodyEnd,
        text: `${prefix}${begin}${newline}${terminated(value ?? existing)}${end}${suffix}`,
      });
    }
    let result = body;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
    }
    if (appended) {
      const gap =
        !result || result.endsWith(newline + newline)
          ? ''
          : result.endsWith(newline)
            ? newline
            : newline + newline;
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

  private static decisionSectionBlock(key: DecisionKey, text: string): string {
    const { begin, end } = sectionMarkers(key);
    return `## ${sectionHeading(key)}\n\n${begin}\n${text ? `${text}\n` : ''}${end}`;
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
    if (parser.format.resolve() === '2.x') {
      return editRecord(
        parser,
        'decision',
        () => parser.getDecision(decisionId, true),
        (d) => recordKey('decision', d.id),
        (source, current, config) =>
          editDecision(
            source,
            current,
            updates,
            config,
            nowTimestamp(),
            BacklogWriter.updateDecisionSections
          )
      );
    }
    const dec = await parser.getDecision(decisionId);
    parser.format.assertLegacyWrite();
    if (!dec) {
      throw new Error(`Decision ${decisionId} not found`);
    }

    checkStorage(parser.getBacklogPath(), dec.filePath);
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
    const sections: Partial<Record<DecisionKey, string>> = {};
    for (const key of DECISION_KEY_LIST) {
      const value = changedOnly(updates[key], dec[key]);
      if (value !== undefined) sections[key] = value;
    }

    // As upstream's updateDecisionSections: a marked body (v1.56+) is replaced between its
    // markers; every unmarked section is wrapped in markers when the decision is written, edited
    // or not, keeping its text byte-for-byte. A write that changes nothing leaves the file as is.
    const metadataChanged =
      frontmatter.title !== originalTitle || frontmatter.status !== originalStatus;
    if (metadataChanged || Object.keys(sections).length > 0) {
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
    parser.format.assertLegacyWrite();
    if (!dec) {
      throw new Error(`Decision ${decisionId} not found`);
    }
    fs.unlinkSync(dec.filePath);
  }
}
