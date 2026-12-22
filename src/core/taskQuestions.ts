import { isDeepStrictEqual } from 'node:util';
import { formatUtcTimestamp } from './utcTimestamp';
import { findQuestionSection, sectionMarkers, sectionHeading } from './sectionScanner';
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

export interface QuestionPost {
  body: string;
  author?: string;
  /** The exact unanswered question seen when the user began composing. */
  replyTo?: TaskQuestion;
}

function formatMessage(label: string, message: TaskQuestionMessage) {
  const quote = message.body
    .split('\n')
    .map((line) => (line ? '> ' + line : '>'))
    .join('\n');
  return (
    label +
    ' ' +
    message.createdDate +
    (message.author ? ' by ' + message.author : '') +
    '\n\n' +
    quote
  );
}

function formatQuestion(q: TaskQuestion) {
  const parts = ['### Q' + q.index, formatMessage('Asked', q)];
  if (q.answer) parts.push(formatMessage('Answered', q.answer));
  const suffix = q.promotionId ? ' <!-- promotion: ' + q.promotionId + ' -->' : '';
  if (q.decisionId) parts.push('Decision: ' + q.decisionId + suffix);
  else if (q.pendingDecisionId) parts.push('Promoting to: ' + q.pendingDecisionId + suffix);
  return parts.join('\n\n');
}

function read(body: string) {
  const block = findQuestionSection(body)?.marked;
  return block ? parseQuestionsSection(body.slice(block.bodyStart, block.bodyEnd)) : [];
}

/** The writer supplies LF-normalized text from inside the owning task lock. */
export function postToQuestions(body: string, post: QuestionPost): string {
  const text = typeof post.body === 'string' ? post.body.replace(/\r\n?/g, '\n').trim() : '';
  if (!text) throw new Error('A question or answer cannot be empty.');
  const author = post.author?.replace(/\s+/g, ' ').trim();
  const message = { body: text, createdDate: formatUtcTimestamp(), ...(author && { author }) };
  const questions = read(body);
  if (post.replyTo !== undefined) {
    const target = questions.find((q) => q.index === post.replyTo?.index);
    if (target?.answer) throw new Error('Q' + target.index + ' already has an answer.');
    if (!target || !isDeepStrictEqual(target, post.replyTo))
      throw new Error('The question changed. Check it again before replying.');
    target.answer = message;
  } else {
    const index = questions.reduce((n, q) => Math.max(n, q.index), 0) + 1;
    if (!Number.isSafeInteger(index))
      throw new Error('No question number is available on this task.');
    questions.push({ index, ...message });
  }
  const content = '\n' + questions.map(formatQuestion).join('\n\n') + '\n';
  const existing = findQuestionSection(body)?.marked;
  let result: string;
  if (existing) result = body.slice(0, existing.bodyStart) + content + body.slice(existing.bodyEnd);
  else {
    const { begin, end } = sectionMarkers('questions');
    const block = '## ' + sectionHeading('questions') + '\n\n' + begin + content + end;
    result = body ? body + '\n\n' + block : block;
    // A trailing code fence or HTML block can swallow the appended markers.
    try {
      if (!findQuestionSection(result)) result = block + '\n\n' + body;
    } catch {
      result = block + '\n\n' + body;
    }
  }
  if (!isDeepStrictEqual(read(result), questions))
    throw new Error('Cannot safely save the task questions.');
  return result;
}
