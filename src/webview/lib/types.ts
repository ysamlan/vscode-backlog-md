/**
 * Tab modes for the unified Tasks view
 */
export type TabMode =
  'kanban' | 'list' | 'drafts' | 'completed' | 'archived' | 'dashboard' | 'docs' | 'decisions';

/**
 * Re-export core types for use in webview components
 *
 * This provides a clean import path for webview code to access
 * the shared type definitions without reaching into src/core.
 */
export type {
  Task,
  TaskStatus,
  TaskPriority,
  TaskIdDisplayMode,
  TaskSource,
  TaskFolder,
  TaskConflict,
  TasksViewSettings,
  ChecklistItem,
  Milestone,
  BacklogConfig,
  BacklogDocument,
  BacklogDecision,
  DecisionStatus,
  DocumentType,
  WebviewMessage,
  ExtensionMessage,
  DataSourceMode,
} from '../../core/types';
export {
  isArchivedTask,
  isReadOnlyTask,
  isTerminalStatus,
  inStatusColumn,
  statusMenuOptions,
  getReadOnlyTaskContext,
} from '../../core/types';
export type { PriorityOption } from '../../core/priorityConfig';

/**
 * Dashboard statistics data structure
 */
export interface DashboardStats {
  totalTasks: number;
  completedCount: number;
  /** Tasks in the final configured status */
  doneCount: number;
  byStatus: Record<string, number>;
  /** Counts by stored priority value; tasks with none are counted in noPriority */
  byPriority: Record<string, number>;
  noPriority: number;
  milestones: MilestoneStats[];
}

export interface MilestoneStats {
  name: string;
  total: number;
  done: number;
}

/**
 * Task detail view data sent from extension
 */
export interface TaskDetailData {
  recordLinks?: import('../../core/recordLinkTypes').TaskLinks & { version: number };
  focusQuestion?: number;
  questions?: {
    writable: boolean;
    rows: Array<{
      question: import('../../core/types').TaskQuestion;
      html: string;
      answerHtml?: string;
      decision?: { title: string; status: string; archived?: boolean };
    }>;
  };
  task: import('../../core/types').Task;
  statuses: string[];
  /** Configured priorities, highest first */
  priorities: import('../../core/priorityConfig').PriorityOption[];
  uniqueLabels: string[];
  uniqueAssignees: string[];
  milestones: Array<{ id: string; label: string }>;
  blocksTaskIds: string[];
  linkableTasks: Array<{ id: string; title: string; status: string }>;
  isBlocked: boolean;
  missingDependencyIds?: string[];
  descriptionHtml: string;
  planHtml: string;
  notesHtml: string;
  finalSummaryHtml: string;
  isDraft?: boolean;
  isArchived?: boolean;
  isReadOnly?: boolean;
  readOnlyReason?: string;
  parentTask?: { id: string; title: string };
  nestedSubtasks?: Pick<
    import('../../core/types').Task,
    'id' | 'title' | 'status' | 'parentTaskId'
  >[];
  subtaskSummaries?: Array<{ id: string; title: string; status: string }>;
}
