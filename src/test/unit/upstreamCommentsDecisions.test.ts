/**
 * TASK-167.5: task Comments and decision section markers, as upstream Backlog.md v1.57.4
 * writes them (`src/markdown/structured-sections.ts`, `src/markdown/serializer.ts`).
 *
 * The fixtures are real upstream output, produced by `serializeTask` / `serializeDecision`
 * from the v1.57.4 tag. Tests run against a real temporary backlog folder (no fs mocks).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BacklogWriter } from '../../core/BacklogWriter';
import { BacklogParser } from '../../core/BacklogParser';
import { parseCommentsSection } from '../../core/taskComments';

const FRONTMATTER =
  "---\nid: TASK-9\ntitle: With comments\nstatus: To Do\nassignee: []\ncreated_date: '2026-11-20T10:00:00Z'\nlabels: []\ndependencies: []\n---\n";

const COMMENTS =
  '## Comments\n\n<!-- COMMENTS:BEGIN -->\nauthor: @alice\ncreated: 2026-11-21T09:00:00Z\n\n---\n\nFirst comment\n\n## Not a task heading\n\nstill the comment.\n\n---\n<!-- COMMENTS:END -->\n';

const HEAD =
  '\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nDesc.\n<!-- SECTION:DESCRIPTION:END -->\n\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 AC one\n<!-- AC:END -->\n\n';

const FINAL_SUMMARY =
  '## Final Summary\n\n<!-- SECTION:FINAL_SUMMARY:BEGIN -->\nSummary.\n<!-- SECTION:FINAL_SUMMARY:END -->\n';

/** serializeTask output: comments and a final summary, no implementation notes. */
const UPSTREAM_TASK_WITH_COMMENTS = `${FRONTMATTER}${HEAD}${COMMENTS}\n${FINAL_SUMMARY}`;

/** The same task after upstream adds implementation notes: they go before Comments. */
const UPSTREAM_BODY_WITH_NOTES = `${HEAD}## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nAdded notes.\n<!-- SECTION:NOTES:END -->\n\n${COMMENTS}\n${FINAL_SUMMARY}`;

/** serializeTask output for comments with no final summary, then upstream adding one. */
const UPSTREAM_TASK_COMMENTS_ONLY = `${FRONTMATTER}${HEAD}${COMMENTS}`;
const UPSTREAM_BODY_WITH_LATE_SUMMARY = `${HEAD}${COMMENTS}\n## Final Summary\n\n<!-- SECTION:FINAL_SUMMARY:BEGIN -->\nLate summary.\n<!-- SECTION:FINAL_SUMMARY:END -->\n`;

/** serializeDecision output from upstream v1.57.4. */
const UPSTREAM_DECISION =
  "---\nid: decision-3\ntitle: Use Svelte\ndate: '2026-11-20T10:00:00Z'\nstatus: superseded\nupdated_date: '2026-11-25T10:00:00Z'\nsuperseded_by: decision-4\n---\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nCtx text.\n\n## Not a heading\n\nmore context.\n<!-- SECTION:CONTEXT:END -->\n\n## Decision\n\n<!-- SECTION:DECISION:BEGIN -->\nWe use Svelte.\n<!-- SECTION:DECISION:END -->\n\n## Consequences\n\n<!-- SECTION:CONSEQUENCES:BEGIN -->\nSmaller bundles.\n<!-- SECTION:CONSEQUENCES:END -->\n\n## Alternatives\n\n<!-- SECTION:ALTERNATIVES:BEGIN -->\nReact.\n<!-- SECTION:ALTERNATIVES:END -->\n\n";

/** The markdown after the frontmatter block. */
function body(content: string): string {
  return content.slice(content.indexOf('\n---\n', 4) + 5);
}

let root: string;
let backlog: string;
let parser: BacklogParser;
const writer = new BacklogWriter();

function writeFile(relative: string, content: string): string {
  const filePath = path.join(backlog, relative);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return filePath;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'comments-decisions-'));
  backlog = path.join(root, 'backlog');
  fs.mkdirSync(path.join(backlog, 'tasks'), { recursive: true });
  fs.writeFileSync(path.join(backlog, 'config.yml'), 'project_name: Test\n');
  parser = new BacklogParser(backlog);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('task comments', () => {
  it('parses upstream comments without letting a heading in one change the task', async () => {
    writeFile('tasks/task-9 - With-comments.md', UPSTREAM_TASK_WITH_COMMENTS);
    const task = await parser.getTask('TASK-9');

    expect(task?.comments).toEqual([
      {
        index: 1,
        author: '@alice',
        createdDate: '2026-11-21T09:00:00Z',
        body: 'First comment\n\n## Not a task heading\n\nstill the comment.',
      },
    ]);
    expect(task?.description).toBe('Desc.');
    expect(task?.implementationNotes).toBeUndefined();
    expect(task?.finalSummary).toBe('Summary.');
  });

  it('reads several comments, with or without an author', () => {
    const section =
      'author: @alice\ncreated: 2026-11-21T09:00:00Z\n\n---\n\nFirst comment\n\nwith two paragraphs.\n\n---\n\ncreated: 2026-11-22T09:00:00Z\n\n---\n\nSecond, no author.\n\n---\n';
    expect(parseCommentsSection(section)).toEqual([
      {
        index: 1,
        author: '@alice',
        createdDate: '2026-11-21T09:00:00Z',
        body: 'First comment\n\nwith two paragraphs.',
      },
      { index: 2, createdDate: '2026-11-22T09:00:00Z', body: 'Second, no author.' },
    ]);
  });

  it('reads the v1.46 format that marks each comment', () => {
    const section =
      '<!-- COMMENT:BEGIN -->\nauthor: bob\ncreated: 2026-01-02 10:00\n\nLegacy body.\n<!-- COMMENT:END -->\n<!-- COMMENT:BEGIN -->\nNo metadata.\n<!-- COMMENT:END -->\n';
    expect(parseCommentsSection(section)).toEqual([
      { index: 1, author: 'bob', createdDate: '2026-01-02 10:00', body: 'Legacy body.' },
      { index: 2, createdDate: '', body: 'No metadata.' },
    ]);
  });

  it('leaves a task without comments without a comments list', async () => {
    writeFile('tasks/task-9 - No-comments.md', `${FRONTMATTER}${HEAD}`);
    expect((await parser.getTask('TASK-9'))?.comments).toBeUndefined();
  });

  it('keeps the comments byte-for-byte when the task is edited', async () => {
    const filePath = writeFile('tasks/task-9 - With-comments.md', UPSTREAM_TASK_WITH_COMMENTS);
    await writer.updateTask('TASK-9', { title: 'Renamed', description: 'New desc.' }, parser);

    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain(`\n${COMMENTS}\n`);
    expect((await parser.getTask('TASK-9'))?.comments).toHaveLength(1);
  });

  it('leaves the file byte-for-byte when saved with every section it reads', async () => {
    const filePath = writeFile('tasks/task-9 - With-comments.md', UPSTREAM_TASK_WITH_COMMENTS);
    const task = await parser.getTask('TASK-9');
    await writer.updateTask(
      'TASK-9',
      { description: task?.description, finalSummary: task?.finalSummary },
      parser
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(UPSTREAM_TASK_WITH_COMMENTS);
  });

  it('adds implementation notes before the comments, as upstream does', async () => {
    const filePath = writeFile('tasks/task-9 - With-comments.md', UPSTREAM_TASK_WITH_COMMENTS);
    await writer.updateTask('TASK-9', { implementationNotes: 'Added notes.' }, parser);

    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(UPSTREAM_BODY_WITH_NOTES);
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationNotes).toBe('Added notes.');
    expect(task?.comments).toHaveLength(1);
  });

  it('does not mistake a heading inside a comment for the section it names', async () => {
    const notesInComment = COMMENTS.replace('## Not a task heading', '## Notes');
    const filePath = writeFile(
      'tasks/task-9 - With-comments.md',
      `${FRONTMATTER}${HEAD}${notesInComment}\n${FINAL_SUMMARY}`
    );
    await writer.updateTask('TASK-9', { implementationNotes: 'Added notes.' }, parser);

    const written = body(fs.readFileSync(filePath, 'utf-8'));
    expect(written).toBe(UPSTREAM_BODY_WITH_NOTES.replace('## Not a task heading', '## Notes'));
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationNotes).toBe('Added notes.');
    expect(task?.comments?.[0].body).toContain('## Notes');
  });

  it('places a section by ## lines in a code fence too, as upstream does', async () => {
    const fenced =
      '\n## Description\n\nExample:\n\n```markdown\n## Comments\n```\n\n## Final Summary\n\nDone.\n';
    const filePath = writeFile('tasks/task-9 - With-comments.md', `${FRONTMATTER}${fenced}`);
    await writer.updateTask('TASK-9', { implementationNotes: 'Notes.' }, parser);

    const written = body(fs.readFileSync(filePath, 'utf-8'));
    // Upstream v1.57.4 ignores code fences here (TASK-177): the fenced `## Comments` ends the
    // Description and is where it puts Notes, inside the fence
    expect(written).toContain(
      '```markdown\n\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nNotes.\n<!-- SECTION:NOTES:END -->\n\n## Comments\n```'
    );
    expect((await parser.getTask('TASK-9'))?.description).toBe('Example:\n\n```markdown');
  });

  it('adds a description without touching a ## Description inside a comment', async () => {
    const descInComment = COMMENTS.replace('## Not a task heading', '## Description');
    const filePath = writeFile(
      'tasks/task-9 - With-comments.md',
      `${FRONTMATTER}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 AC one\n<!-- AC:END -->\n\n${descInComment}`
    );
    await writer.updateTask('TASK-9', { description: 'Real description.' }, parser);

    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain(descInComment);
    const task = await parser.getTask('TASK-9');
    expect(task?.description).toBe('Real description.');
    expect(task?.comments?.[0].body).toContain('## Description');
  });

  it('reads and replaces a legacy section past a heading in its code example', async () => {
    const legacy =
      '\n## Implementation Notes\n\nBefore.\n\n~~~~markdown\n```\n## Example\n~~~~\n\nAfter.\n\n## Comments\n\n<!-- COMMENTS:BEGIN -->\nauthor: @alice\ncreated: 2026-11-21T09:00:00Z\n\n---\n\nKept.\n\n---\n<!-- COMMENTS:END -->\n';
    const filePath = writeFile('tasks/task-9 - With-comments.md', `${FRONTMATTER}${legacy}`);
    const before = await parser.getTask('TASK-9');
    expect(before?.implementationNotes).toContain('After.');

    await writer.updateTask('TASK-9', { implementationNotes: 'Replaced.' }, parser);
    const written = body(fs.readFileSync(filePath, 'utf-8'));
    expect(written).not.toContain('After.');
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationNotes).toBe('Replaced.');
    expect(task?.comments?.[0].body).toBe('Kept.');
  });

  it('follows a code fence that opens in a list item', async () => {
    const legacy = '\n## Description\n\nSteps:\n\n- ```js\n  run();\n  ```\n\n' + COMMENTS;
    const filePath = writeFile('tasks/task-9 - With-comments.md', `${FRONTMATTER}${legacy}`);
    const before = await parser.getTask('TASK-9');
    expect(before?.description).not.toContain('COMMENTS');
    expect(before?.comments).toHaveLength(1);

    await writer.updateTask('TASK-9', { description: 'New.' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toContain(COMMENTS);
    expect((await parser.getTask('TASK-9'))?.comments).toHaveLength(1);
  });

  it('keeps an unfinished fence in a marked section from hiding the sections after it', async () => {
    const marked =
      '\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nExample:\n\n```\nnever closed\n<!-- SECTION:DESCRIPTION:END -->\n\n' +
      COMMENTS +
      '\n' +
      FINAL_SUMMARY;
    writeFile('tasks/task-9 - With-comments.md', `${FRONTMATTER}${marked}`);
    const task = await parser.getTask('TASK-9');
    expect(task?.comments).toHaveLength(1);
    expect(task?.finalSummary).toBe('Summary.');
  });

  it('reads a CRLF legacy section past a heading in its code example', async () => {
    const legacy =
      '\n## Implementation Notes\n\nBefore.\n\n```\n## Example\n```\n\nAfter.\n\n' + COMMENTS;
    const filePath = writeFile(
      'tasks/task-9 - With-comments.md',
      `${FRONTMATTER}${legacy}`.replace(/\n/g, '\r\n')
    );
    expect((await parser.getTask('TASK-9'))?.implementationNotes).toContain('After.');

    await writer.updateTask('TASK-9', { implementationNotes: 'Replaced.' }, parser);
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationNotes).toBe('Replaced.');
    expect(task?.comments?.[0].body).toBe(
      'First comment\n\n## Not a task heading\n\nstill the comment.'
    );
    expect(fs.readFileSync(filePath, 'utf-8')).not.toContain('After.');
  });

  it('ends a fence opened in a list item when the list item ends', async () => {
    const legacy = '\n## Description\n\n- ~~~js\n  run();\n\n' + COMMENTS;
    const filePath = writeFile('tasks/task-9 - With-comments.md', `${FRONTMATTER}${legacy}`);
    expect((await parser.getTask('TASK-9'))?.comments).toHaveLength(1);

    await writer.updateTask('TASK-9', { description: 'New.' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toContain(COMMENTS);
  });

  it('ignores section markers inside a code example', async () => {
    const legacy =
      '\n## Description\n\nExample:\n\n```\n<!-- SECTION:PLAN:BEGIN -->\nplan\n<!-- SECTION:PLAN:END -->\n```\n\n' +
      COMMENTS;
    writeFile('tasks/task-9 - With-comments.md', `${FRONTMATTER}${legacy}`);
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationPlan).toBeUndefined();
    expect(task?.description).toContain('plan');
    expect(task?.comments).toHaveLength(1);
  });

  it('reads a fence line inside raw HTML as text', async () => {
    const legacy = '\n## Description\n\n<pre>\n~~~\n</pre>\n\n' + COMMENTS;
    const filePath = writeFile('tasks/task-9 - With-comments.md', `${FRONTMATTER}${legacy}`);
    expect((await parser.getTask('TASK-9'))?.comments).toHaveLength(1);
    await writer.updateTask('TASK-9', { description: 'New.' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toContain(COMMENTS);
  });

  it('ends a fence left open in a checklist at its end marker', async () => {
    const content =
      '\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 One\n```\n<!-- AC:END -->\n\n' +
      COMMENTS +
      '\n' +
      FINAL_SUMMARY;
    writeFile('tasks/task-9 - With-comments.md', `${FRONTMATTER}${content}`);
    const task = await parser.getTask('TASK-9');
    expect(task?.comments).toHaveLength(1);
    expect(task?.finalSummary).toBe('Summary.');
  });

  it('keeps a ## Comments example inside a marked description in the description', async () => {
    const content =
      '\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nFormat:\n\n## Comments\n\n<!-- COMMENTS:BEGIN -->\nauthor: @x\ncreated: 2026-01-01T00:00:00Z\n\n---\n\nExample\n\n---\n<!-- COMMENTS:END -->\n\nEnd of description.\n<!-- SECTION:DESCRIPTION:END -->\n';
    writeFile('tasks/task-9 - With-comments.md', `${FRONTMATTER}${content}`);
    const task = await parser.getTask('TASK-9');
    expect(task?.comments).toBeUndefined();
    expect(task?.description).toContain('End of description.');
  });

  it('adds a final summary after the comments, as upstream does', async () => {
    const filePath = writeFile('tasks/task-9 - With-comments.md', UPSTREAM_TASK_COMMENTS_ONLY);
    await writer.updateTask('TASK-9', { finalSummary: 'Late summary.' }, parser);

    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(UPSTREAM_BODY_WITH_LATE_SUMMARY);
  });

  it('adds an implementation plan after the acceptance criteria', async () => {
    const filePath = writeFile('tasks/task-9 - With-comments.md', UPSTREAM_TASK_WITH_COMMENTS);
    await writer.updateTask('TASK-9', { implementationPlan: '1. Step' }, parser);

    const written = body(fs.readFileSync(filePath, 'utf-8'));
    expect(written).toBe(
      `${HEAD}## Implementation Plan\n\n<!-- SECTION:PLAN:BEGIN -->\n1. Step\n<!-- SECTION:PLAN:END -->\n\n${COMMENTS}\n${FINAL_SUMMARY}`
    );
  });
});

describe('decision section markers', () => {
  it('reads marked sections as clean text, and updated_date and superseded_by', async () => {
    writeFile('decisions/decision-3 - Use-Svelte.md', UPSTREAM_DECISION);
    const [decision] = await parser.getDecisions();

    expect(decision).toMatchObject({
      id: 'DECISION-3',
      status: 'superseded',
      updatedDate: '2026-11-25T10:00:00Z',
      supersededBy: 'decision-4',
      context: 'Ctx text.\n\n## Not a heading\n\nmore context.',
      decision: 'We use Svelte.',
      consequences: 'Smaller bundles.',
      alternatives: 'React.',
    });
  });

  it('ignores text after a marked body, as upstream does', async () => {
    writeFile(
      'decisions/decision-1 - Stray.md',
      "---\nid: decision-1\ntitle: Stray\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nInside.\n<!-- SECTION:CONTEXT:END -->\nTrailing.\n\n## Decision\n\nUnmarked decision.\n"
    );
    const [decision] = await parser.getDecisions();
    expect(decision.context).toBe('Inside.');
    expect(decision.decision).toBe('Unmarked decision.');
  });

  it('reads a section whose marker does not follow its heading as unmarked, as upstream', async () => {
    writeFile(
      'decisions/decision-1 - Lead.md',
      "---\nid: decision-1\ntitle: Lead\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Context\n\nLead-in.\n\n```markdown\n<!-- SECTION:CONTEXT:BEGIN -->\nExample.\n<!-- SECTION:CONTEXT:END -->\n```\n\nMore.\n\n## Decision\n\nKept.\n"
    );
    const [decision] = await parser.getDecisions();
    expect(decision.context).toContain('Lead-in.');
    expect(decision.context).toContain('More.');
    expect(decision.decision).toBe('Kept.');
  });

  it('leaves an upstream decision byte-for-byte when saved with the sections it reads', async () => {
    const filePath = writeFile('decisions/decision-3 - Use-Svelte.md', UPSTREAM_DECISION);
    const decision = await parser.getDecision('DECISION-3');
    await writer.updateDecision(
      'DECISION-3',
      {
        context: decision?.context,
        decision: decision?.decision,
        consequences: decision?.consequences,
        alternatives: decision?.alternatives,
      },
      parser
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(UPSTREAM_DECISION);
  });

  it('replaces only the edited body between its markers and stamps updated_date', async () => {
    const filePath = writeFile('decisions/decision-3 - Use-Svelte.md', UPSTREAM_DECISION);
    await writer.updateDecision('DECISION-3', { consequences: 'Faster builds.' }, parser);

    const written = fs.readFileSync(filePath, 'utf-8');
    expect(body(written)).toBe(
      body(UPSTREAM_DECISION).replace('Smaller bundles.', 'Faster builds.')
    );
    expect(written).not.toContain("updated_date: '2026-11-25T10:00:00Z'");
    expect(written).toMatch(/\nupdated_date: '\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z'\n/);
    expect(written).toContain('\nsuperseded_by: decision-4\n');
  });

  it('wraps every unmarked section in markers when the decision is edited, as upstream', async () => {
    const filePath = writeFile(
      'decisions/decision-1 - Legacy.md',
      "---\nid: decision-1\ntitle: Legacy\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Context\n\nOld context.\n\n## Decision\n\nKept.\n"
    );
    await writer.updateDecision('DECISION-1', { context: 'New context.' }, parser);

    // upstream updateDecisionSections output: the edited body replaced, the other section's
    // text kept byte-for-byte between new markers
    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '## Context\n<!-- SECTION:CONTEXT:BEGIN -->\nNew context.\n<!-- SECTION:CONTEXT:END -->\n## Decision\n<!-- SECTION:DECISION:BEGIN -->\n\nKept.\n<!-- SECTION:DECISION:END -->\n'
    );
    const [decision] = await parser.getDecisions();
    expect(decision.context).toBe('New context.');
    expect(decision.decision).toBe('Kept.');
  });

  // Upstream finds unmarked sections by mdast-util-from-markdown's depth-2 headings
  // (decisionSectionRanges); each expected body is upstream v1.57.4's
  // updateDecisionSections output for a Context edit
  it.each([
    [
      'a setext heading ends a section',
      '## Context\n\nOld.\n\nOptions\n-------\n\nMore.\n\n## Decision\n\nKept.\n',
      { context: 'Old.', decision: 'Kept.' },
      '## Context\n<!-- SECTION:CONTEXT:BEGIN -->\nNew.\n<!-- SECTION:CONTEXT:END -->\nOptions\n-------\n\nMore.\n\n## Decision\n<!-- SECTION:DECISION:BEGIN -->\n\nKept.\n<!-- SECTION:DECISION:END -->\n',
    ],
    [
      'a heading with a tab after ## ends a section',
      '## Context\n\nOld.\n\n##\tOther\n\nMore.\n',
      { context: 'Old.' },
      '## Context\n<!-- SECTION:CONTEXT:BEGIN -->\nNew.\n<!-- SECTION:CONTEXT:END -->\n##\tOther\n\nMore.\n',
    ],
    [
      'an indented heading ends a section at its #',
      '## Context\n\nOld.\n\n ## Decision\n\nKept.\n',
      { context: 'Old.', decision: 'Kept.' },
      '## Context\n<!-- SECTION:CONTEXT:BEGIN -->\nNew.\n<!-- SECTION:CONTEXT:END -->\n## Decision\n<!-- SECTION:DECISION:BEGIN -->\n\nKept.\n<!-- SECTION:DECISION:END -->\n',
    ],
    [
      'a heading indented with a tab in a list item is the item’s',
      '## Context\n\nOld.\n\n- item\n\n\t## Decision\n\nKept.\n',
      { context: 'Old.\n\n- item\n\n\t## Decision\n\nKept.' },
      '## Context\n<!-- SECTION:CONTEXT:BEGIN -->\nNew.\n<!-- SECTION:CONTEXT:END -->\n',
    ],
    [
      'a marked body’s unfinished fence ends at its END marker',
      '## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\n```\nunclosed\n<!-- SECTION:CONTEXT:END -->\n\n## Decision\n\nKept.\n',
      { context: '```\nunclosed', decision: 'Kept.' },
      '## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nNew.\n<!-- SECTION:CONTEXT:END -->\n\n## Decision\n<!-- SECTION:DECISION:BEGIN -->\n\nKept.\n<!-- SECTION:DECISION:END -->\n',
    ],
  ])('finds sections by mdast headings, as upstream: %s', async (_name, text, read, written) => {
    const filePath = writeFile(
      'decisions/decision-1 - Headings.md',
      `---\nid: decision-1\ntitle: Headings\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n${text}`
    );
    const [decision] = await parser.getDecisions();
    // toEqual skips undefined fields, so a section `read` leaves out must read as none
    expect({
      context: decision.context,
      decision: decision.decision,
      consequences: decision.consequences,
      alternatives: decision.alternatives,
    }).toEqual(read);

    await writer.updateDecision('DECISION-1', { context: 'New.' }, parser);
    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(written);
  });

  it('reads CRLF sections with LF line breaks, as upstream, so saving them back changes nothing', async () => {
    const content = UPSTREAM_DECISION.replace(/\n/g, '\r\n');
    const filePath = writeFile('decisions/decision-3 - Use-Svelte.md', content);
    const decision = await parser.getDecision('DECISION-3');
    expect(decision?.context).toBe('Ctx text.\n\n## Not a heading\n\nmore context.');

    await writer.updateDecision('DECISION-3', { context: decision?.context }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('refuses an edit when a bare CR makes a section end before it starts', async () => {
    // mdast ends lines at a bare CR, upstream's body lookup only at LF: upstream's writer
    // would write the inverted range and corrupt the file
    const content =
      "---\nid: decision-1\ntitle: CR\ndate: '2026-11-20T10:00:00Z'\nstatus: proposed\n---\n## Context\rOld\r## Decision\nKept.\n";
    const filePath = writeFile('decisions/decision-1 - CR.md', content);
    await expect(
      writer.updateDecision('DECISION-1', { status: 'accepted' }, parser)
    ).rejects.toThrow(/line endings/);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('migrates legacy sections on a status-only edit, and leaves a no-op edit alone', async () => {
    const content =
      "---\nid: decision-1\ntitle: Legacy\ndate: '2026-11-20T10:00:00Z'\nstatus: proposed\n---\n## Context\n\nCtx.\n";
    const filePath = writeFile('decisions/decision-1 - Legacy.md', content);
    await writer.updateDecision('DECISION-1', {}, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);

    await writer.updateDecision('DECISION-1', { status: 'accepted' }, parser);
    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '## Context\n<!-- SECTION:CONTEXT:BEGIN -->\n\nCtx.\n<!-- SECTION:CONTEXT:END -->\n'
    );
  });

  it('keeps the next section when wrapping an empty legacy section', async () => {
    writeFile(
      'decisions/decision-1 - Legacy.md',
      "---\nid: decision-1\ntitle: Legacy\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Context\n## Decision\nKeep this decision.\n"
    );
    await writer.updateDecision('DECISION-1', { context: 'New context.' }, parser);

    const [decision] = await parser.getDecisions();
    expect(decision.context).toBe('New context.');
    expect(decision.decision).toBe('Keep this decision.');
  });

  it('treats a marker mentioned inline or indented as text', async () => {
    const filePath = writeFile(
      'decisions/decision-1 - Markers.md',
      "---\nid: decision-1\ntitle: Markers\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nWrite `<!-- SECTION:CONTEXT:END -->` to close it, e.g.\n\n    <!-- SECTION:CONTEXT:END -->\n\nmore context.\n<!-- SECTION:CONTEXT:END -->\n\n## Decision\n\n<!-- SECTION:DECISION:BEGIN -->\nKept.\n<!-- SECTION:DECISION:END -->\n"
    );
    const [decision] = await parser.getDecisions();
    expect(decision.context).toContain('more context.');
    expect(decision.context).toContain('    <!-- SECTION:CONTEXT:END -->');

    await writer.updateDecision('DECISION-1', { context: 'Replaced.' }, parser);
    const written = body(fs.readFileSync(filePath, 'utf-8'));
    expect(written).toContain(
      '<!-- SECTION:CONTEXT:BEGIN -->\nReplaced.\n<!-- SECTION:CONTEXT:END -->\n\n## Decision'
    );
    expect(written).not.toContain('more context.');
  });

  it('treats a begin marker with no end as text, and refuses to wrap it, as upstream', async () => {
    const content =
      "---\nid: decision-1\ntitle: Broken\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nCtx.\n\n## Decision\n\nKeep this decision.\n";
    const filePath = writeFile('decisions/decision-1 - Broken.md', content);
    expect((await parser.getDecisions())[0].decision).toBe('Keep this decision.');

    // Wrapping the stray marker line would give it a structural meaning
    await expect(
      writer.updateDecision('DECISION-1', { context: 'New context.' }, parser)
    ).rejects.toThrow(/reserved marker line/);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('keeps the leading indentation of decision text', async () => {
    const created = await writer.createDecision(backlog, 'Indented', {
      context: '    code block\n\nprose',
    });
    expect(fs.readFileSync(created.filePath, 'utf-8')).toContain(
      '<!-- SECTION:CONTEXT:BEGIN -->\n    code block\n\nprose\n<!-- SECTION:CONTEXT:END -->'
    );
  });

  it('refuses to edit a section the decision has twice, as upstream does', async () => {
    const content =
      "---\nid: decision-1\ntitle: Twice\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Context\n\nOne.\n\n## Context\n\nTwo.\n";
    const filePath = writeFile('decisions/decision-1 - Twice.md', content);
    await expect(writer.updateDecision('DECISION-1', { context: 'New.' }, parser)).rejects.toThrow(
      /more than one "## Context"/
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('refuses a marker line in the text of a new decision, as upstream', async () => {
    await expect(
      writer.createDecision(backlog, 'Bad', { context: 'a\n<!-- SECTION:CONTEXT:END -->\nb' })
    ).rejects.toThrow(/reserved marker line/);
  });

  it('keeps a body equal to the one read back, and its updated_date', async () => {
    const content =
      "---\nid: decision-1\ntitle: Same\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\n    indented code\n<!-- SECTION:CONTEXT:END -->\n";
    const filePath = writeFile('decisions/decision-1 - Same.md', content);
    const [decision] = await parser.getDecisions();
    await writer.updateDecision('DECISION-1', { context: decision.context }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('reads an indented heading as a heading in the parser and the writer alike', async () => {
    const filePath = writeFile(
      'decisions/decision-1 - Indented.md',
      "---\nid: decision-1\ntitle: Indented\ndate: '2026-11-20T10:00:00Z'\nstatus: proposed\n---\n## Context\n\nCtx.\n\n  ## Decision\n\nChosen.\n"
    );
    expect((await parser.getDecisions())[0].decision).toBe('Chosen.');
    await writer.updateDecision('DECISION-1', { status: 'accepted' }, parser);
    const [decision] = await parser.getDecisions();
    expect(decision.context).toBe('Ctx.');
    expect(decision.decision).toBe('Chosen.');
    expect(fs.readFileSync(filePath, 'utf-8')).toContain('<!-- SECTION:DECISION:BEGIN -->');
  });

  it('matches decision section titles exactly, as upstream', async () => {
    writeFile(
      'decisions/decision-1 - Drivers.md',
      "---\nid: decision-1\ntitle: Drivers\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Decision Drivers\n\nSpeed.\n\n## Decision\n\n<!-- SECTION:DECISION:BEGIN -->\nGo fast.\n<!-- SECTION:DECISION:END -->\n"
    );
    expect((await parser.getDecisions())[0].decision).toBe('Go fast.');
  });

  it('creates decisions with marked sections that read back', async () => {
    const { filePath } = await writer.createDecision(backlog, 'Pick a bundler', {
      context: 'Slow builds.',
      decision: 'Use Vite.',
    });

    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain(
      '## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nSlow builds.\n<!-- SECTION:CONTEXT:END -->'
    );
    expect(written).toContain(
      '## Alternatives\n\n<!-- SECTION:ALTERNATIVES:BEGIN -->\n<!-- SECTION:ALTERNATIVES:END -->'
    );
    expect(written).not.toContain('updated_date');
    const [decision] = await parser.getDecisions();
    expect(decision).toMatchObject({ context: 'Slow builds.', decision: 'Use Vite.' });
    expect(decision.alternatives).toBeUndefined();
  });
});

describe('decision cache', () => {
  it('parses a decision again only when its file changes', async () => {
    const filePath = writeFile('decisions/decision-3 - Use-Svelte.md', UPSTREAM_DECISION);
    const parse = vi.spyOn(parser, 'parseDecisionContent');

    await parser.getDecisions();
    await parser.getDecision('DECISION-3');
    expect(parse).toHaveBeenCalledTimes(1);

    // Same size, written at once: only the text tells it changed
    fs.writeFileSync(filePath, UPSTREAM_DECISION.replace('React.', 'Vue.!'));
    expect((await parser.getDecision('DECISION-3'))?.alternatives).toBe('Vue.!');
    expect(parse).toHaveBeenCalledTimes(2);

    fs.rmSync(filePath);
    expect(await parser.getDecisions()).toEqual([]);
  });
});
