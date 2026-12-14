/**
 * TASK-175: a milestone's description is read and written with one rule, upstream
 * v1.57.4's `extractSection(rawContent, "Description")`: the text after a `## Description`
 * heading up to the next `## ` line, trimmed. Tests run against a real temporary backlog.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BacklogWriter } from '../../core/BacklogWriter';
import { BacklogParser } from '../../core/BacklogParser';
import { milestoneDescriptionRange } from '../../core/sectionScanner';

/** serializeMilestoneContent output from upstream v1.57.4 (createMilestone). */
const UPSTREAM_MILESTONE =
  '---\nid: m-1\ntitle: "Launch"\n---\n\n## Description\n\nMilestone: Launch\n';

let root: string;
let backlog: string;
const writer = new BacklogWriter();

function writeMilestone(content: string): string {
  const filePath = path.join(backlog, 'milestones', 'm-1 - launch.md');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return filePath;
}

async function readDescription(): Promise<string | undefined> {
  const milestones = await new BacklogParser(backlog).getMilestones();
  return milestones.find((m) => m.id === 'm-1')?.description;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'milestone-description-'));
  backlog = path.join(root, 'backlog');
  fs.mkdirSync(path.join(backlog, 'milestones'), { recursive: true });
  fs.writeFileSync(path.join(backlog, 'config.yml'), 'project_name: Test\n');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('milestoneDescriptionRange', () => {
  const text = (body: string) => {
    const range = milestoneDescriptionRange(body);
    return range && body.slice(range.start, range.end).trim();
  };

  it('runs from the heading to the next ## line, as upstream extractSection does', () => {
    expect(text('\n## Description\n\nFirst\n\n## Notes\n\nlater\n')).toBe('First');
    expect(text('## Description\n\nOnly\n')).toBe('Only');
  });

  it('matches the title in any letter case, with trailing blanks, and nothing else', () => {
    expect(text('## description  \n\nLower\n')).toBe('Lower');
    expect(text('## Project description\n\nNo\n')).toBeUndefined();
    expect(text('## Descriptions\n\nNo\n')).toBeUndefined();
    expect(text('Intro\n ## Description\n\nNo\n')).toBeUndefined();
    // upstream trims the body first, so an indented heading at its start still counts
    expect(text('  ## Description\n\nYes\n')).toBe('Yes');
  });

  it('ends at any ## line, in a code fence too, but not at ### or an indented ##', () => {
    expect(text('## Description\n\nA\n### Sub\nB\n  ## In\nC\n```\n## Fenced\n```\n')).toBe(
      'A\n### Sub\nB\n  ## In\nC\n```'
    );
  });

  it('finds the closing heading in the trimmed body, as upstream does', () => {
    // upstream trims the trailing space, so the last line is `##`, not a `## ` heading
    expect(text('## Description\n\nShip\n\n## ')).toBe('Ship\n\n##');
  });

  it('takes the first Description section', () => {
    expect(text('## Description\n\nOne\n\n## Description\n\nTwo\n')).toBe('One');
  });

  it('keeps HTML comment lines, as upstream does', () => {
    expect(text('## Description\n\n<!-- note -->\nText\n')).toBe('<!-- note -->\nText');
  });
});

describe('milestone description parsing', () => {
  it('reads upstream createMilestone output', async () => {
    writeMilestone(UPSTREAM_MILESTONE);
    expect(await readDescription()).toBe('Milestone: Launch');
  });

  it('reads only the Description section, not later sections or other description headings', async () => {
    writeMilestone(
      '---\nid: m-1\ntitle: Launch\n---\n\n## Description\n\nShip it.\n\n## Goals\n\nGoal text\n\n## Extra description\n\nMore\n'
    );
    expect(await readDescription()).toBe('Ship it.');
  });

  it('reads a CRLF file', async () => {
    writeMilestone(UPSTREAM_MILESTONE.replace(/\n/g, '\r\n'));
    expect(await readDescription()).toBe('Milestone: Launch');
  });

  it('prefers the body section over a legacy frontmatter description', async () => {
    writeMilestone('---\nid: m-1\ntitle: Launch\ndescription: Old\n---\n\n## Description\n\nNew\n');
    expect(await readDescription()).toBe('New');
  });

  it('falls back to a frontmatter description when the body has no Description section', async () => {
    writeMilestone('---\nid: m-1\ntitle: Launch\ndescription: Legacy\n---\n\nSome text\n');
    expect(await readDescription()).toBe('Legacy');
  });
});

describe('milestone description edits', () => {
  it('replaces only the description, keeping later sections byte-for-byte', async () => {
    const after = '## Goals\n\n- one\n- two\n\n## Notes\n\n```\n## not a heading in md\n```\n';
    const filePath = writeMilestone(
      `---\nid: m-1\ntitle: Launch\n---\n\n## Description\n\nOld text\n\n${after}`
    );
    await writer.updateMilestone('m-1', { description: 'New text' }, new BacklogParser(backlog));
    const written = fs.readFileSync(filePath, 'utf-8');
    expect(written).toBe(
      `---\nid: m-1\ntitle: Launch\n---\n\n## Description\n\nNew text\n\n${after}`
    );
    expect(await readDescription()).toBe('New text');
  });

  it('replaces the text the parser shows when the section ends at a fenced ## line', async () => {
    const filePath = writeMilestone(
      '---\nid: m-1\ntitle: Launch\n---\n\n## Description\n\nIntro\n```\n## Fenced\n```\n'
    );
    const parser = new BacklogParser(backlog);
    expect(await readDescription()).toBe('Intro\n```');
    await writer.updateMilestone('m-1', { description: 'Changed' }, parser);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(
      '---\nid: m-1\ntitle: Launch\n---\n\n## Description\n\nChanged\n\n## Fenced\n```\n'
    );
  });

  it('appends a Description section without losing a body that has none', async () => {
    const filePath = writeMilestone(
      '---\nid: m-1\ntitle: Launch\n---\n\n# Launch\n\nIntro text\n\n## Goals\n\nGoal text\n'
    );
    await writer.updateMilestone('m-1', { description: 'Added' }, new BacklogParser(backlog));
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(
      '---\nid: m-1\ntitle: Launch\n---\n\n# Launch\n\nIntro text\n\n## Goals\n\nGoal text\n\n## Description\n\nAdded\n'
    );
    expect(await readDescription()).toBe('Added');
  });

  it('appends a missing Description section after a fenced ## line, not inside the fence', async () => {
    const filePath = writeMilestone(
      '---\nid: m-1\ntitle: Launch\n---\n\nExample:\n```md\n## Heading\n```\n'
    );
    await writer.updateMilestone('m-1', { description: 'Added' }, new BacklogParser(backlog));
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(
      '---\nid: m-1\ntitle: Launch\n---\n\nExample:\n```md\n## Heading\n```\n\n## Description\n\nAdded\n'
    );
  });

  it('keeps trailing blank lines and spaces when appending a Description section', async () => {
    const filePath = writeMilestone('---\nid: m-1\ntitle: Launch\n---\n\nProse  \n\n\n');
    await writer.updateMilestone('m-1', { description: 'Added' }, new BacklogParser(backlog));
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(
      '---\nid: m-1\ntitle: Launch\n---\n\nProse  \n\n\n## Description\n\nAdded\n'
    );
  });

  it('finds an indented Description heading at the start of the body, as upstream trims the body', async () => {
    const filePath = writeMilestone(
      '---\nid: m-1\ntitle: Launch\n---\n\n  ## Description\n\nExisting\n\n## Goals\n'
    );
    expect(await readDescription()).toBe('Existing');
    await writer.updateMilestone('m-1', { description: 'New' }, new BacklogParser(backlog));
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(
      '---\nid: m-1\ntitle: Launch\n---\n\n  ## Description\n\nNew\n\n## Goals\n'
    );
  });

  it('saves back an unchanged description that reads as a ## line', async () => {
    const content = '---\nid: m-1\ntitle: Launch\n---\n\n## Description\n\n  ## Example\n';
    const filePath = writeMilestone(content);
    expect(await readDescription()).toBe('## Example');
    await writer.updateMilestone('m-1', { description: '## Example' }, new BacklogParser(backlog));
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('appends a Description section to a body with no ## heading', async () => {
    const filePath = writeMilestone('---\nid: m-1\ntitle: Launch\n---\n\nJust prose\n');
    await writer.updateMilestone('m-1', { description: 'Added' }, new BacklogParser(backlog));
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(
      '---\nid: m-1\ntitle: Launch\n---\n\nJust prose\n\n## Description\n\nAdded\n'
    );
  });

  it('leaves the file alone when the description is unchanged', async () => {
    const content =
      '---\nid: m-1\ntitle: "Launch"\nextra: x # kept\n---\n\n## Description\n\nSame\n\n## Goals\n';
    const filePath = writeMilestone(content);
    await writer.updateMilestone('m-1', { description: 'Same\n' }, new BacklogParser(backlog));
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });

  it('clears a description, keeping the heading and the next section', async () => {
    const filePath = writeMilestone(
      '---\nid: m-1\ntitle: Launch\n---\n\n## Description\n\nOld\n\n## Goals\n\nG\n'
    );
    await writer.updateMilestone('m-1', { description: '' }, new BacklogParser(backlog));
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(
      '---\nid: m-1\ntitle: Launch\n---\n\n## Description\n\n## Goals\n\nG\n'
    );
    expect(await readDescription()).toBeUndefined();
  });

  it('keeps CRLF line endings', async () => {
    const filePath = writeMilestone(
      '---\r\nid: m-1\r\ntitle: Launch\r\n---\r\n\r\n## Description\r\n\r\nOld\r\n\r\n## Goals\r\n\r\nG\r\n'
    );
    await writer.updateMilestone('m-1', { description: 'New' }, new BacklogParser(backlog));
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(
      '---\r\nid: m-1\r\ntitle: Launch\r\n---\r\n\r\n## Description\r\n\r\nNew\r\n\r\n## Goals\r\n\r\nG\r\n'
    );
  });

  it('writes CRLF description text without doubling carriage returns', async () => {
    const filePath = writeMilestone(
      '---\r\nid: m-1\r\ntitle: Launch\r\n---\r\n\r\n## Description\r\n\r\nOld\r\n'
    );
    await writer.updateMilestone('m-1', { description: 'A\r\nB' }, new BacklogParser(backlog));
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(
      '---\r\nid: m-1\r\ntitle: Launch\r\n---\r\n\r\n## Description\r\n\r\nA\r\nB\r\n'
    );
  });

  it('refuses a description with a ## line, which would read back as a new section', async () => {
    const content = '---\nid: m-1\ntitle: Launch\n---\n\n## Description\n\nOld\n';
    const filePath = writeMilestone(content);
    await expect(
      writer.updateMilestone('m-1', { description: 'A\n## B\nC' }, new BacklogParser(backlog))
    ).rejects.toThrow(/## /);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(content);
  });
});
