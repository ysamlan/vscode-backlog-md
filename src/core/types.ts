import type { PriorityOption } from './priorityConfig';

/**
 * Task status values matching Backlog.md format.
 * Supports arbitrary custom statuses from config.yml in addition to the built-in ones.
 */
export type TaskStatus = string;

/** Upstream's DEFAULT_STATUSES, used when config.yml configures none. */
export const DEFAULT_STATUSES: readonly string[] = ['To Do', 'In Progress', 'Done'];

/**
 * A config.yml list entry as text, as upstream reads every entry: 100, true or an unquoted date
 * (which js-yaml reads as a Date) is text too. Anything else (null, a map) is ''.
 */
export function configText(entry: unknown): string {
  if (typeof entry === 'string') return entry;
  if (typeof entry === 'number' || typeof entry === 'boolean') return String(entry);
  if (entry instanceof Date && !isNaN(entry.getTime())) return entry.toISOString().slice(0, 10);
  return '';
}

/**
 * The configured statuses, trimmed, or upstream's defaults when config.yml configures none
 * (upstream's buildKanbanStatusGroups trims them too).
 */
export function effectiveStatuses(
  statuses: readonly unknown[] | undefined | null
): readonly string[] {
  const configured = Array.isArray(statuses)
    ? statuses.map((s) => configText(s).trim()).filter(Boolean)
    : [];
  if (configured.length === 0) return DEFAULT_STATUSES;
  // A status listed twice (in any letter case) keeps its last place, so the final status stays
  // the last one configured
  const seen = new Set<string>();
  const unique: string[] = [];
  for (let i = configured.length - 1; i >= 0; i--) {
    const key = configured[i].toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.unshift(configured[i]);
    }
  }
  return unique;
}

/**
 * Whether a task belongs in a board column: a configured status matches in any letter case,
 * any other status only as spelled (upstream's buildKanbanStatusGroups).
 */
export function inStatusColumn(
  taskStatus: string,
  column: string,
  statuses: readonly string[]
): boolean {
  const status = taskStatus.trim();
  if (status === column.trim()) return true;
  const lower = column.trim().toLowerCase();
  return status.toLowerCase() === lower && statuses.some((s) => s.trim().toLowerCase() === lower);
}

/**
 * Choices for a status menu: the configured statuses, plus a task's current status when config
 * does not list it, so the menu shows what the file holds.
 */
export function statusMenuOptions(statuses: readonly string[], current?: string): string[] {
  const status = current?.trim();
  if (!status || statuses.some((s) => s.trim().toLowerCase() === status.toLowerCase())) {
    return [...statuses];
  }
  return [...statuses, status];
}

/**
 * The final ("done") status is the last configured status, or upstream's default `Done`
 * when none are configured. Compared trimmed and case-insensitively, as upstream.
 */
export function isTerminalStatus(status: string | undefined, statuses: readonly string[]): boolean {
  const effective = effectiveStatuses(statuses);
  const terminal = effective[effective.length - 1].trim();
  if (!terminal) return false;
  return (status ?? '').trim().toLowerCase() === terminal.toLowerCase();
}

/**
 * A task priority: one of config.yml `priorities`, lowercased (high/medium/low when none are
 * configured). See priorityConfig.ts.
 */
export type TaskPriority = string;

/**
 * User preference for how task IDs are displayed in Tasks webview
 */
export type TaskIdDisplayMode = 'full' | 'number' | 'hidden';

export interface TasksViewSettings {
  taskIdDisplay: TaskIdDisplayMode;
}

/**
 * A checklist item (used for acceptance criteria and definition of done)
 */
export interface ChecklistItem {
  id: number;
  text: string;
  checked: boolean;
}

/**
 * Task source indicating where the task was loaded from (cross-branch feature)
 */
export type TaskSource = 'local' | 'remote' | 'completed' | 'local-branch';

/**
 * Which folder a task lives in within the backlog directory
 */
/** 'archive' covers archive/tasks/, archive/drafts/ and the legacy completed/ folder */
export const TASK_FOLDERS = ['tasks', 'completed', 'archive/tasks'];
export type TaskFolder = 'tasks' | 'drafts' | 'archive' | 'completed';

/**
 * Represents a Backlog.md task
 */
export interface Task {
  id: string;
  title: string;
  status: TaskStatus;
  priority?: TaskPriority;
  description?: string;
  labels: string[];
  assignee: string[];
  milestone?: string;
  dependencies: string[];
  acceptanceCriteria: ChecklistItem[];
  definitionOfDone: ChecklistItem[];
  implementationNotes?: string;
  finalSummary?: string;
  implementationPlan?: string;
  references?: string[];
  documentation?: string[];
  decisions?: string[];
  fieldUpdatedAt?: TaskFieldTimes;
  /** Only fields supplied by other checkouts need attribution. */
  fieldSources?: Partial<Record<TaskField, FieldSource>>;
  /** null when the resolved record has no matching local file. */
  checkoutDependency?: Pick<Task, 'id' | 'status' | 'title' | 'dependencies'> | null;
  sourceDependencies?: Record<string, Pick<Task, 'id' | 'status'> | null>;
  workflowHistory?: WorkflowEvent[];
  /** Project-relative files the task changed (upstream `modified_files`, v1.45+) */
  modifiedFiles?: string[];
  type?: string;
  /** Upstream `project` (v1.51+), one of config `projects` */
  project?: string;
  /** Per-task status change callback (overrides config `onStatusChange`) */
  onStatusChange?: string;
  /** Upstream `## Comments` (v1.46+), oldest first; absent when the task has none */
  comments?: TaskComment[];
  questions?: TaskQuestion[];
  /** Keep malformed files visible but do not offer structured question edits. */
  questionError?: string;
  /** Upstream `due_date` (v1.51+): a calendar day, `YYYY-MM-DD` */
  dueDate?: string;
  parentTaskId?: string;
  folder?: TaskFolder;
  /** The exact local bytes seen when choosing a 2.x record for a move or deletion. */
  fileRevision?: string;
  filePath: string;
  createdAt?: string;
  updatedAt?: string;
  ordinal?: number; // For custom ordering within status columns (fractional indexing)

  // Cross-branch fields (upstream compatibility)
  source?: TaskSource; // Where the task was loaded from
  branch?: string; // Branch the task was found on
  lastModified?: Date; // Last modification timestamp for conflict resolution
  reporter?: string; // Task reporter (upstream field)
  subtasks?: string[]; // IDs of subtask children
  subtaskSummaries?: Array<{ id: string; title: string; status: string }>; // Enriched subtask data
  blocksTaskIds?: string[]; // Reverse dependencies: tasks that depend on this task
  blockingDependencyIds?: string[]; // Dependency IDs currently blocking this task in views
}

export const TASK_FIELDS = ['status', 'assignee', 'labels', 'content'] as const;
export type TaskField = (typeof TASK_FIELDS)[number];
export interface FieldSource {
  branch: string;
  commit: string;
  path: string;
  worktree?: string;
  revision: string;
}
export type TaskFieldTimes = Partial<Record<(typeof TASK_FIELDS)[number], string>>;
export interface WorkflowEvent {
  at: string;
  from?: string;
  status?: string;
  checked?: { ac?: number[]; dod?: number[] };
  unchecked?: { ac?: number[]; dod?: number[] };
}

/**
 * Returns true when a task should be treated as read-only in the UI.
 * Cross-branch/remote tasks are view-only and must not allow mutations.
 */
const TASK_ID_BODY = /^(?:([a-z][a-z0-9_]*)-)?(\d+(?:\.\d+)*)$/i;

/** The prefix of a task ID (`TASK` for `task-5`), or undefined for a bare number like `5`. */
export function taskIdPrefix(id: string): string | undefined {
  return (
    id.trim().match(TASK_ID_BODY)?.[1]?.toUpperCase() ??
    id
      .trim()
      .match(/^([a-z]+)-/i)?.[1]
      ?.toUpperCase()
  );
}

/**
 * A task ID in comparable form, as upstream's canonicalTaskId: uppercased, with leading zeros
 * dropped from each numeric segment as strings (no number coercion, so very long IDs stay
 * distinct). A bare number such as `5` takes `defaultPrefix`. `task-001`, `TASK-1` and `1`
 * are the same task; `BUG-1` is not.
 */
export function canonicalTaskId(id: string, defaultPrefix = 'TASK'): string {
  const trimmed = id.trim();
  const match = trimmed.match(TASK_ID_BODY);
  if (!match) return trimmed.toUpperCase();
  const prefix = (match[1] ?? defaultPrefix).toUpperCase();
  const body = match[2]
    .split('.')
    .map((segment) => segment.replace(/^0+/, '') || '0')
    .join('.');
  return `${prefix}-${body}`;
}

/**
 * Whether two task IDs name the same task, as upstream's taskIdsEqual: a bare number takes
 * the other side's prefix, and leading zeros are cosmetic.
 */
export function taskIdsEqual(left: string, right: string): boolean {
  const prefix = taskIdPrefix(left) ?? taskIdPrefix(right) ?? 'TASK';
  return canonicalTaskId(left, prefix) === canonicalTaskId(right, prefix);
}

/**
 * Archived tasks are read-only until restored (upstream Backlog.md v1.54+).
 */
export function isArchivedTask(task?: Pick<Task, 'folder'>): boolean {
  return task?.folder === 'archive' || task?.folder === 'completed';
}

export function isReadOnlyTask(task?: Pick<Task, 'source' | 'branch'>): boolean {
  if (!task) return false;
  return task.source === 'remote' || task.source === 'local-branch';
}

/**
 * Human-readable source context for read-only task messaging.
 */
export function getReadOnlyTaskContext(task?: Pick<Task, 'source' | 'branch'>): string {
  if (!task) return 'non-local source';
  if (task.branch) return task.branch;
  if (task.source === 'remote') return 'remote source';
  if (task.source === 'local-branch') return 'another branch';
  return 'non-local source';
}

/**
 * Represents a milestone
 */
export interface Milestone {
  id: string;
  name: string;
  description?: string;
}

/**
 * Document type for backlog docs
 */
export type DocumentType = 'readme' | 'guide' | 'specification' | 'other';

/**
 * Decision status for ADR-style decisions
 */
export type DecisionStatus = 'proposed' | 'accepted' | 'rejected' | 'superseded';

/** Draft IDs and filenames can be reused after promotion. For these and
 * undated records require the exact file the composer opened on. */
export function questionOwner(task: Task) {
  return task.folder === 'drafts' || !task.createdAt ? task.fileRevision : task.createdAt;
}

export interface TaskQuestionMessage {
  author?: string;
  createdDate: string;
  body: string;
}

export interface TaskQuestion extends TaskQuestionMessage {
  index: number;
  answer?: TaskQuestionMessage;
  decisionId?: string;
  pendingDecisionId?: string;
  promotionId?: string;
}

/** A comment in a task's `## Comments` section (upstream v1.46+) */
export interface TaskComment {
  /** 1-based position in the section */
  index: number;
  author?: string;
  /** As written, normally `YYYY-MM-DDTHH:mm:ssZ`; '' when the comment has none */
  createdDate: string;
  /** Markdown */
  body: string;
}

/**
 * Represents a Backlog.md document (from backlog/docs/)
 */
export interface BacklogDocument {
  /** On 2.x a plain file has no ID. Its path is relative to docs/, with / separators. */
  kind?: 'file' | 'managed';
  path?: string;
  labels?: string[];
  id: string;
  title: string;
  type?: DocumentType;
  tags: string[];
  createdAt?: string;
  updatedAt?: string;
  content: string;
  filePath: string;
}

/**
 * Represents a Backlog.md decision (from backlog/decisions/)
 */
export interface BacklogDecision {
  id: string;
  title: string;
  date?: string;
  status?: string;
  modern?: boolean;
  archived?: boolean;
  sourceQuestion?: string;
  promotionId?: string;
  sourceProject?: string;
  sourceDecisionId?: string;
  promotionPending?: boolean;
  /** Upstream `updated_date` (v1.56+) */
  updatedDate?: string;
  /** Upstream `superseded_by` (v1.56+): the decision that replaces this one */
  supersededBy?: string;
  context?: string;
  decision?: string;
  consequences?: string;
  alternatives?: string;
  filePath: string;
}

/**
 * Task resolution strategy for cross-branch conflicts
 */
export type TaskResolutionStrategy = 'most_recent' | 'most_progressed';

/**
 * Backlog.md configuration from config.yml
 *
 * Field names use snake_case to match the canonical YAML format.
 * The parser normalizes camelCase variants (e.g., autoCommit -> auto_commit)
 * so both formats work in config files.
 */
export interface BacklogConfig {
  project_name?: string;
  default_status?: string;
  /** A single assignee, or (upstream v1.50+) a list of them */
  default_assignee?: string | string[];
  default_reporter?: string;
  default_editor?: string;
  statuses?: string[];
  decision_statuses?: string[];
  priorities?: string[];
  /** Task types (upstream v1.48+); defaults to bug/feature/enhancement/task/chore/docs/spike */
  types?: string[];
  backlog_data_version?: string | number;
  /** Task categories on 1.x, child project directories on 2.x. */
  projects?: string[];
  labels?: string[];
  milestones?: Milestone[];
  definition_of_done?: string[];
  date_format?: string;
  max_column_width?: number;
  auto_open_browser?: boolean;
  default_port?: number;
  remote_operations?: boolean;
  auto_commit?: boolean;
  bypass_git_hooks?: boolean;
  check_active_branches?: boolean;
  filesystem_only?: boolean;
  active_branch_days?: number;
  task_prefix?: string;
  timezone_preference?: string;
  include_date_time_in_dates?: boolean;
  on_status_change?: string;

  // Cross-branch config options (upstream compatibility)
  task_resolution_strategy?: TaskResolutionStrategy;
  zero_padded_ids?: number; // Zero-pad IDs to this width (e.g., 3 → TASK-001)
}

/**
 * Message types for webview communication
 */
export type WebviewMessage =
  | { type: 'openConflictFile'; id: string; path: string }
  | { type: 'refresh' }
  | {
      type: 'selectTask';
      taskId: string;
      filePath?: string;
      source?: TaskSource;
      branch?: string;
    }
  | {
      type: 'openTask';
      questionIndex?: number;
      taskId: string;
      filePath?: string;
      source?: TaskSource;
      branch?: string;
    }
  | {
      type: 'updateTaskStatus';
      taskId: string;
      status: TaskStatus;
      ordinal?: number;
      additionalOrdinalUpdates?: Array<{ taskId: string; ordinal: number }>;
    }
  | { type: 'updateTask'; taskId: string; updates: Partial<Task> }
  | { type: 'createTask'; task: Partial<Task> }
  | { type: 'archiveTask'; taskId: string }
  | { type: 'openFile'; filePath: string }
  | { type: 'openWorkspaceFile'; relativePath: string; fragment: string | null }
  | { type: 'reorderTask'; taskId: string; ordinal: number }
  | { type: 'reorderTasks'; updates: Array<{ taskId: string; ordinal: number }> }
  | {
      type: 'toggleChecklistItem';
      taskId: string;
      listType: 'acceptanceCriteria' | 'definitionOfDone';
      itemId: number;
      /** The item as the view showed it; a toggle is refused when it no longer matches */
      itemText?: string;
      itemChecked?: boolean;
      filePath?: string;
      source?: TaskSource;
      branch?: string;
    }
  | { type: 'toggleColumnCollapse'; status: string }
  | { type: 'toggleMilestoneGrouping'; enabled: boolean }
  | { type: 'toggleMilestoneCollapse'; milestone: string }
  | { type: 'filterByStatus'; status: string }
  | { type: 'filterByLabel'; label: string }
  | { type: 'promoteDraft'; taskId: string }
  | { type: 'demoteTask'; taskId: string }
  | { type: 'discardDraft'; taskId: string }
  | { type: 'requestCompletedTasks' }
  | { type: 'createSubtask'; parentTaskId: string }
  | { type: 'addBlockedByLink'; taskId: string }
  | { type: 'addBlocksLink'; taskId: string }
  | { type: 'restoreTask'; taskId: string }
  | { type: 'deleteTask'; taskId: string }
  | {
      type: 'setViewMode';
      mode:
        | 'kanban'
        | 'list'
        | 'drafts'
        | 'completed'
        | 'archived'
        | 'dashboard'
        | 'docs'
        | 'decisions';
    }
  | { type: 'focusTaskPreview' }
  | { type: 'requestCreateTask' }
  | { type: 'requestCreateMilestone' }
  | { type: 'openDocument'; documentId: string }
  | { type: 'openDecision'; decisionId: string }
  | { type: 'initBacklog'; mode: 'defaults' | 'customize' }
  | { type: 'setupAgentIntegration' }
  | { type: 'dismissIntegrationBanner'; prompt?: 'setup' | 'migrate' };

/**
 * Data source mode for task viewing
 */
export type DataSourceMode = 'local-only' | 'cross-branch';

/**
 * Message from extension to webview
 */
export interface TaskConflict {
  id: string;
  files: Array<{ path: string; label: string; revision?: string; relative?: string }>;
}

export type ExtensionMessage =
  | { type: 'tasksUpdated'; tasks: Task[]; conflicts?: TaskConflict[] }
  | { type: 'taskUpdated'; task: Task }
  | { type: 'milestonesUpdated'; milestones: Milestone[] }
  | { type: 'statusesUpdated'; statuses: string[] }
  | { type: 'viewModeChanged'; viewMode: 'kanban' | 'list' }
  | { type: 'taskUpdateSuccess'; taskId: string }
  | { type: 'taskUpdateError'; taskId: string; originalStatus: TaskStatus; message: string }
  | { type: 'noBacklogFolder' }
  | { type: 'error'; message: string }
  | { type: 'dataSourceChanged'; mode: DataSourceMode; reason?: string }
  | { type: 'columnCollapseChanged'; collapsedColumns: string[] }
  | { type: 'milestoneGroupingChanged'; enabled: boolean }
  | { type: 'milestoneCollapseChanged'; collapsedMilestones: string[] }
  | { type: 'setFilter'; filter: string }
  | { type: 'setLabelFilter'; label: string }
  | { type: 'draftsModeChanged'; enabled: boolean }
  | { type: 'completedTasksUpdated'; tasks: Task[] }
  | {
      type: 'activeTabChanged';
      tab:
        | 'kanban'
        | 'list'
        | 'drafts'
        | 'completed'
        | 'archived'
        | 'dashboard'
        | 'docs'
        | 'decisions';
    }
  | { type: 'historyCountsUpdated'; counts?: { completed: number; archived: number } }
  | { type: 'draftCountUpdated'; count: number }
  | { type: 'settingsUpdated'; settings: TasksViewSettings }
  | {
      type: 'statsUpdated';
      stats: {
        totalTasks: number;
        completedCount: number;
        doneCount: number;
        byStatus: Record<string, number>;
        byPriority: Record<string, number>;
        noPriority: number;
        milestones: Array<{ name: string; total: number; done: number }>;
      };
    }
  | {
      type: 'configUpdated';
      config: { modern?: boolean; projectName?: string; priorities?: PriorityOption[] };
    }
  | { type: 'documentsUpdated'; documents: BacklogDocument[] }
  | { type: 'decisionsUpdated'; decisions: BacklogDecision[] }
  | { type: 'taskPreviewCleared' }
  | {
      type: 'taskPreviewData';
      task: Task;
      statuses: string[];
      priorities: PriorityOption[];
      descriptionHtml: string;
      planHtml: string;
      notesHtml: string;
      finalSummaryHtml: string;
      isReadOnly: boolean;
      readOnlyReason?: string;
      subtaskSummaries?: Array<{
        id: string;
        title: string;
        status: string;
        filePath?: string;
        source?: TaskSource;
        branch?: string;
      }>;
    }
  | { type: 'documentData'; document: BacklogDocument; contentHtml: string }
  | { type: 'decisionData'; decision: BacklogDecision; sections: Record<string, string> }
  | { type: 'activeEditedTaskChanged'; taskId: string | null }
  | { type: 'integrationBannerState'; prompt?: 'setup' | 'migrate' };
