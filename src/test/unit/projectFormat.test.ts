import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BacklogParser } from '../../core/BacklogParser';
import { BacklogWriter } from '../../core/BacklogWriter';
import { resolveBacklogDirectory } from '../../core/resolveBacklogDirectory';
import { initializeBacklog } from '../../core/initBacklog';

const writer = new BacklogWriter();
let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'backlog-format-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function project(name: string, config: string, extra = '') {
  const dir = path.join(root, name);
  const backlog = path.join(dir, 'backlog');
  fs.mkdirSync(path.join(backlog, 'tasks'), { recursive: true });
  const file = path.join(backlog, 'tasks', 'task-1 - Sample.md');
  const settings = path.join(backlog, 'config.yml');
  fs.writeFileSync(settings, 'project_name: Sample\n' + config);
  fs.writeFileSync(
    file,
    `---
id: TASK-1
title: Sample
status: To Do
assignee: []
created_date: '2026-11-10T09:11:00Z'
dependencies: []
project: web
custom: retained
${extra}---

## Description

Hello
`
  );
  const parser = new BacklogParser(backlog, settings, dir);
  return { dir, backlog, settings, file, parser };
}

function snapshot() {
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((name) => {
      const file = path.join(root, name);
      return [name, fs.statSync(file).isFile() ? fs.readFileSync(file, 'utf8') : null];
    });
}

describe('project data format', () => {
  it.each(['2', '"2"', 'v2.0.2', '2.0.0', '"2.0.5"'])(
    'recognizes %s, with no writes on open or edit',
    async (marker) => {
      const { parser } = project(
        'current',
        'backlog_data_version: ' + marker + '\nprojects: [web]'
      );
      const before = snapshot();
      expect(parser.format.resolve()).toBe('2.x');
      expect(await parser.getProjectCategories()).toEqual([]);
      expect((await parser.getTask('TASK-1'))?.title).toBe('Sample');
      await expect(writer.updateTask('TASK-1', { project: 'api' }, parser)).rejects.toThrow(/2\.x/);
      expect(snapshot()).toEqual(before);
    }
  );

  it('keeps unmarked legacy projects editable beside 2.x with the same IDs', async () => {
    const old = project('old', 'filesystem_only: true\nprojects: [web, api]');
    fs.mkdirSync(path.join(old.backlog, 'completed'));
    fs.writeFileSync(
      path.join(old.dir, 'AGENTS.md'),
      '<!-- backlog.md-instructions-version: 2.0.0 -->'
    );
    const current = project('new', 'backlog_data_version: v2.0.2');
    expect(old.parser.format.resolve()).toBe('1.x');
    expect(await old.parser.getProjectCategories()).toEqual(['web', 'api']);
    expect((await old.parser.getTask('TASK-1'))?.project).toBe('web');
    expect(current.parser.format.resolve()).toBe('2.x');
    await writer.updateTask('TASK-1', { project: 'api' }, old.parser);
    const written = fs.readFileSync(old.file, 'utf8');
    expect(written).toContain('project: api');
    expect(written).toContain('custom: retained');
    await writer.updateTask('TASK-1', { project: 'api' }, old.parser);
    expect(fs.readFileSync(old.file, 'utf8')).toBe(written);
    expect(fs.readFileSync(current.file, 'utf8')).toContain('project: web');
  });

  it.each([
    'backlog_data_version: v3.0.0',
    'backlog_data_version: v2',
    'backlog_data_version: null',
    'statuses: [',
    'backlog_data_version: [2]',
  ])('protects unsupported or malformed settings %s', async (config) => {
    const { parser } = project('bad', config);
    const before = snapshot();
    expect(['unsupported', 'invalid']).toContain(parser.format.resolve());
    await expect(writer.archiveTask('TASK-1', parser)).rejects.toThrow(/config|unsupported/i);
    expect(snapshot()).toEqual(before);
  });

  it('refreshes the root and folder config, even before a file watcher runs', async () => {
    const { dir, parser, settings } = project('root', 'projects: [web]');
    expect(await parser.getProjectCategories()).toEqual(['web']);
    const override = path.join(dir, 'backlog.config.yml');
    fs.writeFileSync(override, 'backlog_data_version: v2.0.2\nprojects: [./apps/client]');
    expect(resolveBacklogDirectory(dir).configPath).toBe(override);
    expect((await parser.getConfig()).projects).toEqual(['./apps/client']);
    await expect(writer.updateTaskStatus('TASK-1', 'Done', parser)).rejects.toThrow(/2\.x/);
    fs.unlinkSync(override);
    fs.writeFileSync(settings, 'project_name: Test\nbacklog_data_version: 2');
    expect(parser.format.resolve()).toBe('2.x');
    fs.writeFileSync(settings, 'project_name: Test\nprojects: [api]');
    expect(await parser.getProjectCategories()).toEqual(['api']);
  });

  it('guards a custom directory selected by the project config', async () => {
    const custom = path.join(root, 'data', 'work');
    fs.mkdirSync(custom, { recursive: true });
    const config = path.join(root, 'backlog.config.yml');
    fs.writeFileSync(
      config,
      'project_name: Test\nbacklog_directory: data/work\nbacklog_data_version: 2'
    );
    const parser = new BacklogParser(custom, config, root);
    await expect(writer.createDraft(custom, parser)).rejects.toThrow(/2\.x/);
    await expect(writer.createDocument(custom, 'Doc')).rejects.toThrow(/2\.x/);
    await expect(writer.createDecision(custom, 'Decision')).rejects.toThrow(/2\.x/);
    fs.writeFileSync(config, 'project_name: Test\nbacklog_directory: other');
    await expect(writer.createDraft(custom, parser)).rejects.toThrow(/config/i);
    fs.unlinkSync(config);
    await expect(writer.createDraft(custom, parser)).rejects.toThrow(/config/i);
    expect(fs.readdirSync(custom)).toEqual([]);
  });

  it('finds the explicit owner of a nested directory named backlog on path-only creation', async () => {
    const custom = path.join(root, 'data', 'backlog');
    fs.mkdirSync(custom, { recursive: true });
    fs.writeFileSync(path.join(custom, 'config.yml'), 'project_name: Previous');
    fs.writeFileSync(
      path.join(root, 'backlog.config.yml'),
      'project_name: Test\nbacklog_directory: data/backlog\nbacklog_data_version: 2'
    );
    await expect(writer.createDocument(custom, 'Doc')).rejects.toThrow(/2\.x/);
    expect(fs.readdirSync(custom)).toEqual(['config.yml']);
  });

  it('detects new record evidence before the file watcher runs', async () => {
    const { parser, file } = project('early', '');
    expect(parser.format.resolve()).toBe('1.x');
    const changed = fs
      .readFileSync(file, 'utf8')
      .replace('custom: retained', 'workflow_history: []');
    fs.writeFileSync(file, changed);
    await expect(writer.updateTask('TASK-1', { title: 'Edit' }, parser)).rejects.toThrow(/choose/i);
    expect(fs.readFileSync(file, 'utf8')).toBe(changed);
  });

  it('checks linked records before demotion moves the first file', async () => {
    const { parser, backlog } = project('links', '');
    expect(parser.format.resolve()).toBe('1.x');
    fs.writeFileSync(
      path.join(backlog, 'tasks', 'task-2 - Other.md'),
      '---\nid: TASK-2\ntitle: Other\nstatus: To Do\ndependencies: [TASK-1]\nworkflow_history: []\n---\n'
    );
    const before = snapshot();
    await expect(writer.demoteTask('TASK-1', parser)).rejects.toThrow(/choose/i);
    expect(snapshot()).toEqual(before);
  });

  it('recognizes a projects-only workspace without creating a board', () => {
    fs.writeFileSync(
      path.join(root, 'backlog.config.yml'),
      'projects: [./child]\nbacklog_data_version: 2'
    );
    expect(resolveBacklogDirectory(root).backlogPath).toBe(path.join(root, 'backlog'));
    expect(() =>
      initializeBacklog(root, { projectName: 'Example', taskPrefix: 'TASK', statuses: ['Done'] })
    ).toThrow(/already exists/);
    expect(fs.readdirSync(root)).toEqual(['backlog.config.yml']);
  });

  it('checks the version again after awaiting the current task', async () => {
    const { parser, settings, file } = project('race', '');
    const original = fs.readFileSync(file, 'utf8');
    const pending = writer.updateTask('TASK-1', { title: 'Edited' }, parser);
    fs.writeFileSync(settings, 'backlog_data_version: 2');
    await expect(pending).rejects.toThrow(/2\.x/);
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
  });

  it('guards draft discard after a format change and refuses files outside drafts', async () => {
    const { parser, settings, backlog, file } = project('discard', '');
    const draft = await writer.createDraft(backlog, parser);
    expect(() => writer.discardDraft(file, parser)).toThrow(/draft/i);
    fs.writeFileSync(settings, 'backlog_data_version: 2');
    expect(() => writer.discardDraft(draft.filePath, parser)).toThrow(/2\.x/);
    expect(fs.existsSync(draft.filePath)).toBe(true);
    fs.writeFileSync(settings, 'project_name: Old');
    writer.discardDraft(draft.filePath, parser);
    expect(fs.existsSync(draft.filePath)).toBe(false);
  });

  it.each([
    ['decision_statuses: [Draft, Published]', ''],
    ['projects: [./apps/client]', ''],
    ['', 'workflow_history: []\n'],
    ['', 'field_updated_at: {}\n'],
  ])('asks before an unmarked write with newer evidence %s %s', async (config, extra) => {
    const { parser, settings } = project('uncertain', config, extra);
    const other = project('other', config, extra);
    const before = snapshot();
    expect(parser.format.resolve()).toBe('ambiguous');
    await expect(writer.updateTask('TASK-1', { title: 'Replace' }, parser)).rejects.toThrow(
      /choose/i
    );
    parser.format.choose('1.x');
    expect(parser.format.resolve()).toBe('1.x');
    expect(other.parser.format.resolve()).toBe('ambiguous');
    expect(snapshot()).toEqual(before);
    fs.writeFileSync(settings, 'project_name: Test\nbacklog_data_version: 2');
    expect(parser.format.resolve()).toBe('2.x');
  });

  it('blocks creates, moves, deletes and checkbox changes before making a directory or writing data', async () => {
    const { backlog, parser } = project('new', 'backlog_data_version: 2');
    const before = snapshot();
    for (const attempt of [
      () => writer.createDraft(backlog, parser),
      () => writer.createTask(backlog, { title: 'Create' }),
      () => writer.createMilestone(backlog, 'Next'),
      () => writer.createSubtask('TASK-1', backlog, parser),
      () => writer.createDocument(backlog, 'Doc'),
      () => writer.createDecision(backlog, 'Decision'),
      () => writer.archiveTask('TASK-1', parser),
      () => writer.promoteDraft('DRAFT-1', parser),
      () => writer.demoteTask('TASK-1', parser),
      () => writer.deleteTask('TASK-1', parser),
      () => writer.restoreArchivedTask('TASK-1', parser),
      () => writer.toggleChecklistItem('TASK-1', 'acceptanceCriteria', 1, parser),
    ])
      await expect(attempt()).rejects.toThrow(/2\.x/);
    expect(snapshot()).toEqual(before);
  });
});
