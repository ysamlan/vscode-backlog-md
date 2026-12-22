import { describe, expect, it } from 'vitest';
import { needsFeedback, openQuestions } from '../../core/feedback';

describe('needs feedback', () => {
  const message = { body: 'What?', createdDate: '2026-12-22T12:00:00Z' };
  const open = { ...message, index: 2 };
  const closed = { ...message, index: 3, answer: { ...message, body: 'Answer' } };
  it('ignores missing, answered and promoted questions', () => {
    for (const task of [
      {},
      { questions: [] },
      { questions: [closed, { ...closed, index: 4, decisionId: 'decision-1' }] },
    ]) {
      expect(needsFeedback(task)).toBe(false);
      expect(openQuestions(task)).toEqual([]);
    }
  });
  it('counts each task once and targets the newest open index without mutating storage order', () => {
    const first = { ...open, index: 1 };
    const tasks = [
      { questions: [first, closed, open] },
      { questions: [closed] },
      { questions: [first] },
    ];
    expect(tasks.filter(needsFeedback)).toHaveLength(2);
    expect(openQuestions(tasks[0])).toEqual([open, first]);
    expect(tasks[0].questions[0]).toBe(first);
  });
});
