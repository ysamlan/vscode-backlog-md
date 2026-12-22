import * as fs from 'node:fs';
import * as path from 'node:path';
import { load } from 'js-yaml';
import { checkStorage, checkProjectStorage } from './storagePaths';
import { ProjectFormat } from './projectFormat';
import { resolveBacklogDirectory } from './resolveBacklogDirectory';
import type { BacklogRoot } from './BacklogWorkspaceManager';

export function projectPath(root: BacklogRoot) {
  return root.projectRoot ?? root.workspaceFolder.uri.fsPath;
}

function inside(base: string, child: string) {
  const rel = path.relative(base, child);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

export function resolveProject(dir: string) {
  checkStorage(dir, 'backlog.config.yml');
  const result = resolveBacklogDirectory(dir);
  if (result.backlogPath) checkProjectStorage(dir, result.backlogPath);
  return result;
}

function settings(root: BacklogRoot) {
  const raw = root.configPath && load(fs.readFileSync(root.configPath, 'utf8'));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Missing or invalid project settings');
  return raw as Record<string, unknown>;
}

function members(root: BacklogRoot, choices: ReadonlyMap<string, ProjectFormat>) {
  if (!root.configPath || !fs.existsSync(root.configPath)) return [];
  const config = settings(root);
  if (!Array.isArray(config.projects) || !config.projects.length) return [];
  const format =
    choices.get(root.backlogPath) ?? new ProjectFormat(root.backlogPath, projectPath(root));
  if (format.resolve() !== '2.x') return [];
  return config.projects.map((p) => String(p).trim()).filter(Boolean);
}

function selector(folder: string) {
  return (
    path
      .basename(folder)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-_]+|[-_]+$/g, '') || 'project'
  );
}

function identity(dir: string) {
  const info = fs.statSync(dir, { throwIfNoEntry: false, bigint: true });
  if (info && !info.isDirectory()) throw new Error('Expected a project directory at ' + dir);
  return info ? String(info.dev) + ':' + info.ino : path.resolve(dir);
}

/** Resolve the 2.0.5 project tree in config order. Keep the VS Code folder
 * and the actual project root separate. A conflicting selector disables both
 * candidates and their children until the user fixes the configuration. */
export function childrenOf(
  root: BacklogRoot,
  problems: string[],
  choices: ReadonlyMap<string, ProjectFormat>
) {
  const children: BacklogRoot[] = [];
  const seen = new Map<string, BacklogRoot>();
  const selectors = new Map<string, BacklogRoot>();
  const names = new Map<string, BacklogRoot>();
  const unavailable = new Set<BacklogRoot>();
  const parents = new Map<BacklogRoot, BacklogRoot>();
  let boundary: string;
  const walk = (parent: BacklogRoot, paths: string[], ancestors: Set<string>) => {
    const siblings = new Map<string, BacklogRoot>();
    for (const entry of paths) {
      try {
        if (ancestors.size > 16) throw new Error('Project nesting exceeds 16 levels');
        const dir = path.resolve(projectPath(parent), entry);
        if (!inside(projectPath(root), dir))
          throw new Error('Project outside this workspace folder');
        const physical = fs.realpathSync(dir);
        if (!inside(boundary, physical)) throw new Error('Project outside this workspace folder');
        const real = path.join(projectPath(root), path.relative(boundary, physical));
        const { backlogPath, backlogDir, configPath } = resolveProject(real);
        if (!backlogPath || !backlogDir || !configPath || !inside(real, backlogPath))
          throw new Error('No usable backlog configuration');
        const key = identity(backlogPath);
        if (ancestors.has(key)) throw new Error('Workspace cycle or overlapping storage');
        const sibling = siblings.get(key);
        if (sibling) {
          unavailable.add(sibling);
          throw new Error('Duplicate project directory shared with ' + sibling.label);
        }
        const existing = seen.get(key);
        if (existing) {
          siblings.set(key, existing);
          continue;
        }
        const id = selector(dir);
        const child: BacklogRoot = {
          workspaceFolder: root.workspaceFolder,
          projectRoot: real,
          backlogDir,
          backlogPath,
          configPath,
          selector: id,
          label: id,
        };
        const config = settings(child);
        const name = String(config.project_name ?? '').trim();
        child.label = (name || id) + ' (' + id + ')';
        const other = selectors.get(id) ?? names.get(name.toLowerCase());
        if (other) {
          unavailable.add(other);
          throw new Error('Duplicate selector or project name shared with ' + other.label);
        }
        siblings.set(key, child);
        seen.set(key, child);
        selectors.set(id, child);
        if (name) names.set(name.toLowerCase(), child);
        parents.set(child, parent);
        children.push(child);
        walk(child, members(child, choices), new Set([...ancestors, key]));
      } catch (error) {
        problems.push(parent.label + ' / ' + entry + ' — ' + String(error));
      }
    }
  };
  try {
    const entries = members(root, choices);
    if (!entries.length) return [];
    boundary = fs.realpathSync(projectPath(root));
    walk(root, entries, new Set([identity(root.backlogPath)]));
  } catch (error) {
    problems.push(root.label + ' — ' + String(error));
  }
  return children.filter((item) => {
    if (unavailable.has(parents.get(item)!)) unavailable.add(item);
    return !unavailable.has(item);
  });
}
