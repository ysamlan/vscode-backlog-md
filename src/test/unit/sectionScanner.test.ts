/**
 * TASK-174: one section scan shared by BacklogParser and BacklogWriter, following upstream
 * Backlog.md v1.57.4's rules (`src/markdown/structured-sections.ts`). Parser/writer tests run
 * against a real temporary backlog folder, so what a reader sees and what an edit replaces are
 * checked together.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BacklogWriter } from '../../core/BacklogWriter';
import { BacklogParser } from '../../core/BacklogParser';
import { findSection, scanSections, sectionText } from '../../core/sectionScanner';

/** A section's text as the parser shows it: what sectionText finds, trimmed. */
function shown(body: string, key: Parameters<typeof sectionText>[1]): string | undefined {
  return sectionText(body, key)?.trim();
}

describe('scanSections', () => {
  it('finds headings, their keys and where each section ends', () => {
    const body = '\n## Description\n\nText.\n\n## Something else\n\nMore.\n';
    const sections = scanSections(body);
    expect(sections.map((s) => [s.key, s.title])).toEqual([
      ['description', 'Description'],
      [undefined, 'Something else'],
    ]);
    expect(body.slice(sections[0].start, sections[0].end)).toBe('## Description\n\nText.\n\n');
    expect(sections[1].end).toBe(body.length);
  });

  it("attaches a block to a heading only when it is the section's own family", () => {
    const body =
      '## Implementation Notes\n\n<!-- SECTION:PLAN:BEGIN -->\nPlan text.\n<!-- SECTION:PLAN:END -->\n';
    const [notes] = scanSections(body);
    expect(notes.key).toBe('implementationNotes');
    expect(notes.marked).toBeUndefined();
    // The foreign block is still opaque text of the section
    expect(shown(body, 'implementationNotes')).toContain('Plan text.');
  });

  it('attaches a block only when blank lines alone separate it from the heading', () => {
    const body =
      '## Description\n\nIntro.\n<!-- SECTION:DESCRIPTION:BEGIN -->\nMarked.\n<!-- SECTION:DESCRIPTION:END -->\n';
    expect(scanSections(body)[0].marked).toBeUndefined();
  });

  it('accepts trailing whitespace on marker lines, but not indentation', () => {
    const trailing =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->  \nText.\n<!-- SECTION:DESCRIPTION:END -->\t\n';
    expect(shown(trailing, 'description')).toBe('Text.');
    const indented =
      '## Description\n\n <!-- SECTION:DESCRIPTION:BEGIN -->\nText.\n <!-- SECTION:DESCRIPTION:END -->\n';
    expect(scanSections(indented)[0].marked).toBeUndefined();
  });

  it('reads a BEGIN with no END as text that hides nothing after it', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nOpen.\n\n## Final Summary\n\nDone.\n';
    const sections = scanSections(body);
    expect(sections.map((s) => s.key)).toEqual(['description', 'finalSummary']);
    expect(sections[0].marked).toBeUndefined();
  });

  it('depth-counts nested markers of the same family, as upstream findSentinelBlocks', () => {
    const body =
      '## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nOuter.\n<!-- SECTION:NOTES:BEGIN -->\nInner.\n<!-- SECTION:NOTES:END -->\nAfter inner.\n<!-- SECTION:NOTES:END -->\n\n## Final Summary\n\nDone.\n';
    expect(shown(body, 'implementationNotes')).toBe(
      'Outer.\n<!-- SECTION:NOTES:BEGIN -->\nInner.\n<!-- SECTION:NOTES:END -->\nAfter inner.'
    );
    expect(shown(body, 'finalSummary')).toBe('Done.');
  });

  it('reads a ## line inside a list item as list content, not a heading', () => {
    const body =
      '## Description\n\n- Write the plan\n  ## Notes\n  inside the item\n\n1. Ordered\n   ## Summary\n\n## Final Summary\n\nDone.\n';
    const sections = scanSections(body);
    expect(sections.map((s) => s.key)).toEqual(['description', 'finalSummary']);
    expect(shown(body, 'description')).toContain('  ## Notes\n  inside the item');
  });

  it('reads a ## line that ends the list (indented less than its content) as a heading', () => {
    const body = '## Description\n\n- item\n\n ## Notes\n\nNotes text.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'implementationNotes']);
  });

  it('matches titles whole, keeping the short Plan, Notes and Summary names', () => {
    const titles = [
      'Project description',
      'Summary of risks',
      'Planning notes',
      'Decision Drivers',
      'Plan',
      'notes',
      'SUMMARY',
      'Implementation Plan',
    ];
    const body = titles.map((title) => `## ${title}\n\nx\n`).join('\n');
    expect(scanSections(body).map((s) => s.key)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      'implementationPlan',
      'implementationNotes',
      'finalSummary',
      'implementationPlan',
    ]);
  });

  it('prefers the first marked section of a key over an earlier legacy one', () => {
    const body =
      '## Description\n\nLegacy.\n\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nMarked.\n<!-- SECTION:DESCRIPTION:END -->\n';
    expect(shown(body, 'description')).toBe('Marked.');
  });

  it('ignores markers and headings in a code fence', () => {
    const body =
      '## Description\n\n```md\n<!-- SECTION:NOTES:BEGIN -->\n## Notes\n<!-- SECTION:NOTES:END -->\n```\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description']);
  });

  it('hides markers and headings inside another block, such as a comment', () => {
    const body =
      '## Comments\n\n<!-- COMMENTS:BEGIN -->\n<!-- AC:BEGIN -->\n## Acceptance Criteria\n<!-- AC:END -->\n<!-- COMMENTS:END -->\n';
    const sections = scanSections(body);
    expect(sections.map((s) => s.key)).toEqual(['comments']);
    expect(findSection(sections, 'acceptanceCriteria')).toBeUndefined();
  });
});

const FRONTMATTER =
  "---\nid: TASK-9\ntitle: Sections\nstatus: To Do\nassignee: []\ncreated_date: '2026-11-20T10:00:00Z'\nlabels: []\ndependencies: []\n---\n";

/** A comment whose body quotes whole-line Description and AC markers. */
const COMMENT_QUOTING_MARKERS =
  '## Comments\n\n<!-- COMMENTS:BEGIN -->\nauthor: @alice\ncreated: 2026-11-21T09:00:00Z\n\n---\n\nUpstream writes:\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nquoted description\n<!-- SECTION:DESCRIPTION:END -->\n<!-- AC:BEGIN -->\n- [ ] #1 quoted criterion\n<!-- AC:END -->\n\n---\n<!-- COMMENTS:END -->\n';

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

describe('the parser and writer read the same sections', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'section-scanner-'));
    backlog = path.join(root, 'backlog');
    fs.mkdirSync(path.join(backlog, 'tasks'), { recursive: true });
    fs.writeFileSync(path.join(backlog, 'config.yml'), 'project_name: Test\n');
    parser = new BacklogParser(backlog);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('never edits Description or AC markers quoted inside a comment', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n${COMMENT_QUOTING_MARKERS}`
    );
    const before = await parser.getTask('TASK-9');
    expect(before?.description).toBeUndefined();
    expect(before?.acceptanceCriteria).toEqual([]);

    await writer.updateTask(
      'TASK-9',
      // updateTask reads a checklist given as text, as upstreamTaskFormat.test sends it
      { description: 'Real description.', acceptanceCriteria: '- [ ] #1 Real criterion' } as never,
      parser
    );

    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain(COMMENT_QUOTING_MARKERS);
    const task = await parser.getTask('TASK-9');
    expect(task?.description).toBe('Real description.');
    expect(task?.acceptanceCriteria.map((item) => item.text)).toEqual(['Real criterion']);
    expect(task?.comments?.[0].body).toContain('quoted description');
  });

  it('toggles a checklist item in the real section, not one quoted in a comment', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Acceptance Criteria\n\n- [ ] #1 Legacy criterion\n\n${COMMENT_QUOTING_MARKERS}`
    );
    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);

    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain('- [x] #1 Legacy criterion');
    expect(written).toContain('- [ ] #1 quoted criterion');
  });

  it('toggles in the body, past a heading-shaped line in the frontmatter', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      FRONTMATTER.replace('---\n', '---\nnotes: |\n  ## Acceptance Criteria\n') +
        '\n## Acceptance Criteria\n\n- [ ] #1 Real criterion\n'
    );
    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toContain('- [x] #1 Real criterion');
  });

  it('neither reads nor replaces a heading that only contains a section name', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Project description\n\nBackground.\n\n## Summary of risks\n\nRisky.\n`
    );
    const before = await parser.getTask('TASK-9');
    expect(before?.description).toBeUndefined();
    expect(before?.finalSummary).toBeUndefined();

    await writer.updateTask('TASK-9', { description: 'New.', finalSummary: 'Done.' }, parser);

    const written = body(fs.readFileSync(filePath, 'utf-8'));
    expect(written).toContain('## Project description\n\nBackground.\n');
    expect(written).toContain('## Summary of risks\n\nRisky.\n');
    const task = await parser.getTask('TASK-9');
    expect(task?.description).toBe('New.');
    expect(task?.finalSummary).toBe('Done.');
  });

  it('keeps a ## line inside a list item in the section that holds the list', async () => {
    const legacy =
      '\n## Description\n\nSteps:\n\n- Write the plan\n  ## Notes\n  inside the list item\n\n## Final Summary\n\nDone.\n';
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${legacy}`);
    const before = await parser.getTask('TASK-9');
    expect(before?.description).toContain('## Notes\n  inside the list item');
    expect(before?.implementationNotes).toBeUndefined();

    await writer.updateTask('TASK-9', { implementationNotes: 'Real notes.' }, parser);

    const written = body(fs.readFileSync(filePath, 'utf-8'));
    expect(written).toContain('- Write the plan\n  ## Notes\n  inside the list item\n');
    expect(written).toContain(
      '## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nReal notes.\n<!-- SECTION:NOTES:END -->\n\n## Final Summary'
    );
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationNotes).toBe('Real notes.');
    expect(task?.description).toContain('inside the list item');
  });

  it('reads and replaces the whole of a section with nested markers of its family', async () => {
    const nested =
      '\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nOuter.\n<!-- SECTION:NOTES:BEGIN -->\nInner.\n<!-- SECTION:NOTES:END -->\nAfter inner.\n<!-- SECTION:NOTES:END -->\n\n## Final Summary\n\n<!-- SECTION:FINAL_SUMMARY:BEGIN -->\nDone.\n<!-- SECTION:FINAL_SUMMARY:END -->\n';
    const filePath = writeFile('tasks/task-9 - Sections.md', `${FRONTMATTER}${nested}`);
    const before = await parser.getTask('TASK-9');
    expect(before?.implementationNotes).toContain('After inner.');
    expect(before?.finalSummary).toBe('Done.');

    await writer.updateTask('TASK-9', { implementationNotes: 'Clean.' }, parser);

    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nClean.\n<!-- SECTION:NOTES:END -->\n\n## Final Summary\n\n<!-- SECTION:FINAL_SUMMARY:BEGIN -->\nDone.\n<!-- SECTION:FINAL_SUMMARY:END -->\n'
    );
  });

  it('reads and replaces the whole of a decision section with nested markers', async () => {
    const decision =
      "---\nid: decision-3\ntitle: Nested\ndate: '2026-11-20T10:00:00Z'\nstatus: accepted\n---\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nOuter.\n<!-- SECTION:CONTEXT:BEGIN -->\nInner.\n<!-- SECTION:CONTEXT:END -->\nAfter inner.\n<!-- SECTION:CONTEXT:END -->\n\n## Decision\n\n<!-- SECTION:DECISION:BEGIN -->\nKept.\n<!-- SECTION:DECISION:END -->\n";
    const filePath = writeFile('decisions/decision-3 - Nested.md', decision);
    const before = await parser.getDecision('DECISION-3');
    expect(before?.context).toContain('After inner.');
    expect(before?.decision).toBe('Kept.');

    await writer.updateDecision('DECISION-3', { context: 'Clean.' }, parser);

    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\nClean.\n<!-- SECTION:CONTEXT:END -->\n\n## Decision\n\n<!-- SECTION:DECISION:BEGIN -->\nKept.\n<!-- SECTION:DECISION:END -->\n'
    );
  });

  it('shows an HTML comment line in a marked section, so an edit never drops it unseen', async () => {
    writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\n<!-- reviewer: check perf -->\nNotes.\n<!-- SECTION:NOTES:END -->\n`
    );
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationNotes).toBe('<!-- reviewer: check perf -->\nNotes.');
  });

  it('leaves the file byte-for-byte when saved with the text it shows', async () => {
    const tricky = `${FRONTMATTER}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nSteps:\n\n- one\n  ## Notes\n  in the list\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Plan\n\nLegacy plan.\n\n\`\`\`md\n## Final Summary\n\`\`\`\n\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\nOuter.\n<!-- SECTION:NOTES:BEGIN -->\nInner.\n<!-- SECTION:NOTES:END -->\n<!-- SECTION:NOTES:END -->\n\n${COMMENT_QUOTING_MARKERS}\n## Final Summary\n\n<!-- SECTION:FINAL_SUMMARY:BEGIN -->\nDone.\n<!-- SECTION:FINAL_SUMMARY:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', tricky);
    const task = await parser.getTask('TASK-9');
    expect(task?.implementationPlan).toContain('## Final Summary');

    await writer.updateTask(
      'TASK-9',
      {
        description: task?.description,
        implementationPlan: task?.implementationPlan,
        implementationNotes: task?.implementationNotes,
        finalSummary: task?.finalSummary,
      },
      parser
    );

    expect(fs.readFileSync(filePath, 'utf-8')).toBe(tricky);
  });
});
