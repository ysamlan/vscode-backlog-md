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
import {
  findSection,
  foreignBlockRanges,
  scanBody,
  scanSections,
  sectionText,
} from '../../core/sectionScanner';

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

  it('reads a thematic break as a break, not a list item that holds the next heading', () => {
    const body = '## Context\n\nText.\n\n- - -\n\n  ## Decision\n\nKept.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['context', 'decision']);
  });

  it('takes the first # heading outside code fences as the title heading', () => {
    const body = '```sh\n# install dependencies\n```\n\n## Context\n\nx\n\n# Architecture choice\n';
    expect(scanBody(body).titleHeading).toBe('# Architecture choice');
  });

  it("takes a checklist's own block after other text as its marked body", () => {
    const body =
      '## Acceptance Criteria\n\nThese must hold:\n\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n\nTrailing note.\n';
    expect(shown(body, 'acceptanceCriteria')).toBe('- [ ] #1 One');
  });

  it('counts a tab after a list marker to the next tab stop', () => {
    const body = '## Description\n\n-\titem\n  ## Notes\n\nNotes text.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'implementationNotes']);
  });

  it("skips another family's block when pairing markers, so an END quoted in it is text", () => {
    const body =
      '## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- SECTION:NOTES:BEGIN -->\n<!-- AC:END -->\n<!-- SECTION:NOTES:END -->\n- [ ] #2 Two\n<!-- AC:END -->\n';
    expect(shown(body, 'acceptanceCriteria')).toContain('- [ ] #2 Two');
  });

  it('scans many unmatched markers of alternating families quickly', () => {
    const lines = Array.from({ length: 400 }, (_, i) =>
      i % 2 ? '<!-- AC:BEGIN -->' : '<!-- DOD:BEGIN -->'
    );
    const started = Date.now();
    const sections = scanSections(`## Description\n\n${lines.join('\n')}\n\n## Final Summary\n`);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(sections.map((s) => s.key)).toEqual(['description', 'finalSummary']);
  });

  it('keeps a comment that quotes a BEGIN closed at its own END', () => {
    const body =
      '## Comments\n\n<!-- COMMENTS:BEGIN -->\nQuoting:\n<!-- AC:BEGIN -->\n<!-- COMMENTS:END -->\n\n## Implementation Notes\n\n```\n<!-- AC:END -->\n```\n\n## Final Summary\n\nDone.\n';
    const sections = scanSections(body);
    expect(sections.map((s) => s.key)).toEqual(['comments', 'implementationNotes', 'finalSummary']);
    expect(sections[0].marked).toBeDefined();
  });

  it('lets an ordered item numbered other than 1 continue a paragraph, not open a list', () => {
    const body =
      '## Description\n\nFirst sentence.\n2. second sentence\n\n   ## Implementation Notes\n\nNotes.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'implementationNotes']);
  });

  it('does not let quoted foreign markers in two sections pair across the closing END', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nExample:\n<!-- SECTION:PLAN:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n\n## Comments\n\n<!-- COMMENTS:BEGIN -->\nauthor: @a\ncreated: 2026-12-01T00:00:00Z\n\n---\n\nQuoting:\n<!-- SECTION:PLAN:END -->\n<!-- SECTION:DESCRIPTION:END -->\n\n---\n<!-- COMMENTS:END -->\n';
    const sections = scanSections(body);
    expect(sections.map((s) => s.key)).toEqual(['description', 'comments']);
    expect(sectionText(body, 'description')).toBe('Example:\n<!-- SECTION:PLAN:BEGIN -->\n');
    expect(sections[1].marked).toBeDefined();
  });

  it('ends an empty list item at a blank line, so an indented heading after it counts', () => {
    const body = '## Context\n\n-\n\n  ## Decision\n\nKept.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['context', 'decision']);
  });

  it('keeps a multi-paragraph list item open across a blank line', () => {
    const body = '## Context\n\n- item\n\n  ## Decision\n\nText.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['context']);
  });

  it('masks a foreign pair across code examples, as upstream does', () => {
    // Upstream's sentinel tokenizer ignores fences, so its parser hides the item between too
    const text =
      '```\n<!-- SECTION:NOTES:BEGIN -->\n```\n\n- [ ] #1 One\n\n```\n<!-- SECTION:NOTES:END -->\n```\n';
    expect(foreignBlockRanges(text, 'acceptanceCriteria')).toEqual([
      { start: 4, end: text.indexOf('```', text.indexOf('NOTES:END')) },
    ]);
  });

  it('keeps a lazy continuation line in its list item', () => {
    const body =
      '## Description\n\n1. item\ncontinued\n2. ~~~js\n   code\n   ~~~\n\n## Implementation Notes\n\nNotes.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'implementationNotes']);
  });

  it('keeps two marked sections apart when foreign quotes cross between them', () => {
    const body =
      '## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\n<!-- AC:BEGIN -->\n<!-- SECTION:CONTEXT:END -->\n\n## Decision\n\n<!-- SECTION:DECISION:BEGIN -->\nKept.\n<!-- SECTION:DECISION:END -->\n\n## Context\n\n<!-- SECTION:CONTEXT:BEGIN -->\n<!-- AC:END -->\n<!-- SECTION:CONTEXT:END -->\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['context', 'decision', 'context']);
  });

  it('closes a marked body at its END right after a raw HTML line', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n<details>\nMore.\n</details>\n<!-- SECTION:DESCRIPTION:END -->\n\n## Final Summary\n\nDone.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'finalSummary']);
    expect(sectionText(body, 'description')).toBe('<details>\nMore.\n</details>\n');
  });

  it('closes a marked body whose fence is unclosed before a later code example', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n```\nunclosed\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n<!-- SECTION:NOTES:BEGIN -->\n```\ncode\n```\n<!-- SECTION:NOTES:END -->\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'implementationNotes']);
  });

  it('scans crossing marker pairs quickly', () => {
    const lines = [
      ...Array.from({ length: 800 }, () => '<!-- AC:BEGIN -->'),
      ...Array.from({ length: 800 }, () => '<!-- DOD:BEGIN -->'),
      '<!-- SECTION:NOTES:BEGIN -->',
      ...Array.from({ length: 800 }, () => '<!-- DOD:END -->'),
      '<!-- SECTION:NOTES:END -->',
    ];
    const started = Date.now();
    scanSections(`## Description\n\n${lines.join('\n')}\n\n## Final Summary\n`);
    expect(Date.now() - started).toBeLessThan(250);
  });

  it('never pairs foreign markers quoted in code examples in two sections', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n```\n<!-- AC:BEGIN -->\n```\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n```\n<!-- AC:END -->\n<!-- SECTION:DESCRIPTION:END -->\n```\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'implementationNotes']);
    expect(sectionText(body, 'description')).toBe('```\n<!-- AC:BEGIN -->\n```\n');
  });

  it('lets an autolink line be paragraph text that a numbered line continues', () => {
    const body =
      '## Context\n\n<https://example.com>\n2. another note\n\n   ## Decision\n\nKept.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['context', 'decision']);
  });

  it('keeps an END in a closed code example from closing a quoted BEGIN earlier', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nQuoted:\n<!-- AC:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n```\n<!-- AC:END -->\n<!-- SECTION:DESCRIPTION:END -->\n```\n\n## Final Summary\n\nDone.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual([
      'description',
      'implementationNotes',
      'finalSummary',
    ]);
    expect(sectionText(body, 'description')).toBe('Quoted:\n<!-- AC:BEGIN -->\n');
  });

  it('closes a block at its END when a fence inside it is never closed', () => {
    const body =
      '## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n```\nunclosed\n<!-- SECTION:DESCRIPTION:END -->\n\n## Final Summary\n\nDone.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'finalSummary']);
  });

  it('lets an ordered item start after an HTML comment line closed on that line', () => {
    const body =
      '## Description\n\nText.\n<!-- next -->\n2. ```js\n   code\n   ```\n\n## Final Summary\n\nDone.\n';
    expect(scanSections(body).map((s) => s.key)).toEqual(['description', 'finalSummary']);
  });

  // Each body's top-level `## ` headings as upstream's mdast parse (mdast-util-from-markdown)
  // reads them, checked against it when written
  it.each([
    [
      'an HTML block after a list item',
      '## Description\n\n- item\n<div>\n## Implementation Notes\n</div>\n\n## Final Summary\n\nDone.\n',
      ['Description', 'Final Summary'],
    ],
    [
      'a details block after an ordered item',
      '## Description\n\n1. item\n<details>\n## Implementation Notes\n</details>\n\n## Final Summary\n',
      ['Description', 'Final Summary'],
    ],
    [
      'an ordered item after a blockquote',
      '## Description\n\n> A quote\n2. ~~~js\n   code\n   ~~~\n\n## Implementation Notes\n\nNotes.\n',
      ['Description', 'Implementation Notes'],
    ],
    [
      'a paragraph after an item of indented code',
      '## Context\n\n-     code\nparagraph\n\n  ## Decision\n\nKept.\n',
      ['Context', 'Decision'],
    ],
    [
      'a paragraph after indented code in an item',
      '## Context\n\n- item\n\n      code\nparagraph\n\n  ## Decision\n\nKept.\n',
      ['Context', 'Decision'],
    ],
    [
      'a paragraph after an item holding an HTML comment',
      '## Context\n\n- <!-- c -->\nparagraph\n\n  ## Decision\n\nKept.\n',
      ['Context', 'Decision'],
    ],
    [
      'lazy lines then an indented heading in the item',
      '## Context\n\n- item\nlazy one\nlazy two\n  ## Decision\n',
      ['Context'],
    ],
    [
      'a lone closing tag after paragraph text',
      '## Context\n\n<https://x.y>\n</pre>\n## Decision\n\nend\n',
      ['Context', 'Decision'],
    ],
    [
      'a lone closing tag after indented code',
      '## Context\n\n    code\n</pre>\n## Decision\n\nend\n',
      ['Context'],
    ],
    [
      'a lone closing tag after a setext heading',
      '## Context\n\ntext\n===\n</script>\n## Decision\n\nend\n',
      ['Context'],
    ],
    [
      'a pre block closed by another raw-text end tag',
      '## Context\n\n<pre>\n</script>\n\n## Decision\n\nend\n',
      ['Context', 'Decision'],
    ],
    [
      'a paragraph after an item holding an indented subheading',
      '## Context\n\n- item\n    ### Example\nOutside the list.\n\n  ## Decision\n\nKept.\n',
      ['Context', 'Decision'],
    ],
  ])('finds the headings mdast finds: %s', (_name, body, titles) => {
    expect(scanSections(body).map((s) => s.title)).toEqual(titles);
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

  it('keeps a # heading title after a section is added above it', async () => {
    writeFile(
      'tasks/task-9 - Sections.md',
      '---\nid: TASK-9\nstatus: To Do\n---\n\n# TASK-9 - Heading title\n\nText.\n'
    );
    expect((await parser.getTask('TASK-9'))?.title).toBe('Heading title');

    await writer.updateTask('TASK-9', { description: 'Added.' }, parser);

    const task = await parser.getTask('TASK-9');
    expect(task?.title).toBe('Heading title');
    expect(task?.description).toBe('Added.');
  });

  it('keeps prose around a checklist block that does not follow its heading', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Acceptance Criteria\n\nThese must hold:\n\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n\nTrailing note.\n`
    );
    expect((await parser.getTask('TASK-9'))?.acceptanceCriteria.map((i) => i.text)).toEqual([
      'One',
    ]);

    await writer.updateTask(
      'TASK-9',
      { acceptanceCriteria: '- [ ] #1 One\n- [ ] #2 Two' } as never,
      parser
    );

    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Acceptance Criteria\n\nThese must hold:\n\n<!-- AC:BEGIN -->\n- [ ] #1 One\n- [ ] #2 Two\n<!-- AC:END -->\n\nTrailing note.\n'
    );
  });

  it('changes nothing when toggling a checklist the task does not have', async () => {
    const content = `${FRONTMATTER}\n<!-- AC:BEGIN -->\n- [ ] #1 Stray\n<!-- AC:END -->\n\n## Definition of Done\n<!-- DOD:BEGIN -->\n- [ ] #1 Done item\n<!-- DOD:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);
    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('neither reads nor toggles a checklist item in an example block', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 Real\n\nExample notes:\n\n<!-- SECTION:NOTES:BEGIN -->\n- [ ] #1 Example\n<!-- SECTION:NOTES:END -->\n<!-- AC:END -->\n`
    );
    expect((await parser.getTask('TASK-9'))?.acceptanceCriteria.map((i) => i.text)).toEqual([
      'Real',
    ]);

    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);

    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toContain('- [x] #1 Real');
    expect(written).toContain('- [ ] #1 Example');
  });

  it('keeps an example block and prose when checklist items are saved', async () => {
    const content = `${FRONTMATTER}\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [ ] #1 Real\n\nExample notes:\n\n<!-- SECTION:NOTES:BEGIN -->\n- [ ] #1 Example\n<!-- SECTION:NOTES:END -->\n<!-- AC:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);

    // The editor sends back the one item it shows: nothing changed, nothing written
    await writer.updateTask('TASK-9', { acceptanceCriteria: '- [ ] #1 Real' } as never, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);

    await writer.updateTask(
      'TASK-9',
      { acceptanceCriteria: '- [x] #1 Real\n- [ ] #2 Added' } as never,
      parser
    );
    expect(body(fs.readFileSync(filePath, 'utf-8'))).toBe(
      '\n## Acceptance Criteria\n<!-- AC:BEGIN -->\n- [x] #1 Real\n\nExample notes:\n\n<!-- SECTION:NOTES:BEGIN -->\n- [ ] #1 Example\n<!-- SECTION:NOTES:END -->\n\n- [ ] #2 Added\n<!-- AC:END -->\n'
    );
  });

  it('keeps an indented marker example at the start of a section an example when saved', async () => {
    const content = `${FRONTMATTER}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n    <!-- SECTION:DESCRIPTION:BEGIN -->\n    quoted\n    <!-- SECTION:DESCRIPTION:END -->\n<!-- SECTION:DESCRIPTION:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);
    const task = await parser.getTask('TASK-9');
    expect(task?.description?.startsWith('    <!-- SECTION:DESCRIPTION:BEGIN -->')).toBe(true);

    await writer.updateTask('TASK-9', { description: task?.description }, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('refuses to wrap a checklist whose kept text has its own marker line', async () => {
    const content = `${FRONTMATTER}\n## Acceptance Criteria\n\n\`\`\`\n<!-- AC:END -->\n\`\`\`\n\n- [ ] #1 One\n\n## Final Summary\n\nDone.\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);
    expect((await parser.getTask('TASK-9'))?.acceptanceCriteria.map((i) => i.text)).toEqual([
      'One',
    ]);

    await expect(
      writer.updateTask('TASK-9', { acceptanceCriteria: '- [x] #1 One' } as never, parser)
    ).rejects.toThrow('Malformed Acceptance Criteria markers: found <!-- AC:END --> without');
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('keeps a # heading title that a section edit puts inside markers', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      '---\nid: TASK-9\nstatus: To Do\n---\n\n## Description\n\n# Inner title\n\nBody.\n'
    );
    const before = await parser.getTask('TASK-9');
    expect(before?.title).toBe('Inner title');

    await writer.updateTask('TASK-9', { description: '# Inner title\n\nBody, edited.' }, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toContain('\ntitle: Inner title\n');
    expect((await parser.getTask('TASK-9'))?.title).toBe('Inner title');
  });

  it('toggles a marked checklist when the YAML holds a fence-shaped line it cannot rewrite', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      '---\nid: TASK-9\ntitle: Sections\nstatus: To Do\ncustom: !!set {a: null}\nnote: |\n  ~~~md\n  text\n---\n\n## Acceptance Criteria\n\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n'
    );
    expect((await parser.getTask('TASK-9'))?.acceptanceCriteria.map((i) => i.checked)).toEqual([
      false,
    ]);

    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toContain('- [x] #1 One');
  });

  it('keeps a later section when a description edit has marker examples in both', async () => {
    const filePath = writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\n\`\`\`\n<!-- AC:BEGIN -->\n\`\`\`\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n\`\`\`\n<!-- AC:END -->\n<!-- SECTION:DESCRIPTION:END -->\n\`\`\`\n`
    );

    await writer.updateTask('TASK-9', { description: 'Replaced.' }, parser);

    expect(fs.readFileSync(filePath, 'utf-8')).toContain(
      '<!-- SECTION:DESCRIPTION:BEGIN -->\nReplaced.\n<!-- SECTION:DESCRIPTION:END -->\n\n## Implementation Notes\n\n```\n<!-- AC:END -->\n<!-- SECTION:DESCRIPTION:END -->\n```\n'
    );
    expect((await parser.getTask('TASK-9'))?.implementationNotes).toBe(
      '```\n<!-- AC:END -->\n<!-- SECTION:DESCRIPTION:END -->\n```'
    );
  });

  it('refuses a description holding its own END line, even inside another block', async () => {
    const content = `${FRONTMATTER}\n## Description\n\n<!-- SECTION:DESCRIPTION:BEGIN -->\nOld.\n<!-- SECTION:DESCRIPTION:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);

    await expect(
      writer.updateTask(
        'TASK-9',
        {
          description: 'New.\n<!-- AC:BEGIN -->\n<!-- SECTION:DESCRIPTION:END -->\n<!-- AC:END -->',
        },
        parser
      )
    ).rejects.toThrow('reserved marker line "<!-- SECTION:DESCRIPTION:END -->"');
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('treats repeated checklist BEGIN markers as ambiguous, as upstream does', async () => {
    const content = `${FRONTMATTER}\n## Acceptance Criteria\n\n<!-- AC:BEGIN -->\n<!-- AC:BEGIN -->\n- [ ] #1 One\n<!-- AC:END -->\n\n## Implementation Notes\n\n- [ ] #1 Note\n<!-- AC:END -->\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);
    const body = content.slice(FRONTMATTER.length);
    expect(scanSections(body).map((s) => [s.key, !!s.marked])).toEqual([
      ['acceptanceCriteria', false],
      ['implementationNotes', false],
    ]);

    await expect(
      writer.updateTask('TASK-9', { acceptanceCriteria: '- [x] #1 One' } as never, parser)
    ).rejects.toThrow('Malformed Acceptance Criteria markers: found a second <!-- AC:BEGIN -->');
    await writer.toggleChecklistItem('TASK-9', 'acceptanceCriteria', 1, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toContain('- [ ] #1 Note');
  });

  it('refuses to add the first checklist while a stray checklist marker is in the body', async () => {
    const content = `${FRONTMATTER}\n## Description\n\nExample:\n\n\`\`\`\n<!-- AC:END -->\n\`\`\`\n`;
    const filePath = writeFile('tasks/task-9 - Sections.md', content);

    await expect(
      writer.updateTask('TASK-9', { acceptanceCriteria: '- [ ] #1 One' } as never, parser)
    ).rejects.toThrow(
      'Malformed Acceptance Criteria markers: found <!-- AC:END --> without a preceding <!-- AC:BEGIN -->.'
    );
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('reads a CRLF legacy section without a leading blank line', async () => {
    writeFile(
      'tasks/task-9 - Sections.md',
      `${FRONTMATTER}\n## Description\n\nHello\n`.replace(/\n/g, '\r\n')
    );
    expect((await parser.getTask('TASK-9'))?.description).toBe('Hello');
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
