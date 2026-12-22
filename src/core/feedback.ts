import type { Task } from './types';

type WithQuestions = Pick<Task, 'questions' | 'questionError'>;

export function needsFeedback(task: WithQuestions): boolean {
  return !task.questionError && !!task.questions?.some((q) => !q.answer);
}

/** Upstream displays unanswered questions first, descending by index. */
export function openQuestions(task: WithQuestions) {
  return task.questionError
    ? []
    : (task.questions ?? []).filter((q) => !q.answer).sort((a, b) => b.index - a.index);
}
