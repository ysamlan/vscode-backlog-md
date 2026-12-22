import type { TaskQuestion, TaskQuestionMessage } from './types';

/** Parse a quoted message from the Markdown written by Backlog.md 2.0.5. */
function message(label: 'Asked' | 'Answered', metadata = '', quote = ''): TaskQuestionMessage {
  const match = /^(Asked|Answered) (\S+)(?: by (.+))?$/.exec(metadata);
  const lines = quote.split('\n');
  if (!match || match[1] !== label || lines.some((line) => !/^>( |$)/.test(line))) {
    throw new Error(
      `Invalid task question. Expected ${label} metadata followed by a Markdown quote.`
    );
  }
  const body = lines.map((line) => line.replace(/^> ?/, '')).join('\n');
  if (!body.trim()) throw new Error('A task question or answer cannot be empty.');
  return { body, createdDate: match[2], ...(match[3] && { author: match[3] }) };
}

/** Question numbers are stored identities, unlike checklist positions. */
export function parseQuestionsSection(text: string): TaskQuestion[] {
  const content = text.replace(/\r\n/g, '\n').trim();
  if (!content) return [];
  const seen = new Set<number>();
  return content.split(/\n+(?=### Q\d+\s*(?:\n|$))/).map((entry) => {
    const [heading, asked, question, answered, answer, decision, ...extra] =
      entry.split(/\n[\t ]*\n+/);
    const index = Number(/^### Q([1-9]\d*)$/.exec(heading)?.[1]);
    if (!Number.isSafeInteger(index) || seen.has(index) || extra.length) {
      throw new Error('Each task question requires a unique heading such as ### Q1.');
    }
    seen.add(index);
    const result: TaskQuestion = { index, ...message('Asked', asked, question) };
    if (answered) result.answer = message('Answered', answered, answer);
    if (decision) {
      const link =
        /^(Decision|Promoting to): ((?:(?:\.|[a-z0-9][a-z0-9_-]*)::)?decision-[a-zA-Z0-9._-]+)(?: <!-- promotion: ([a-z0-9-]+) -->)?$/.exec(
          decision
        );
      if (!link || !result.answer) throw new Error(`Invalid decision link for question Q${index}.`);
      if (link[1] === 'Decision') result.decisionId = link[2];
      else result.pendingDecisionId = link[2];
      if (link[3]) result.promotionId = link[3];
    }
    return result;
  });
}
