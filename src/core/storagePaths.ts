import { lstatSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Allow an alias for the opened folder, never a redirect inside its storage. */
export function checkStorage(base: string, target: string) {
  const rel = relative(base, resolve(base, target));
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep))
    throw new Error('Outside the selected project: ' + target);
  let current = base;
  for (const part of rel.split(sep)) {
    if (!part) continue;
    current = join(current, part);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error('Redirected storage or config at ' + current);
  }
}

export function localPath(base: string, target: string): boolean {
  try {
    checkStorage(base, target);
    return true;
  } catch {
    return false;
  }
}

export function checkProjectStorage(project: string, backlogPath: string) {
  checkStorage(project, 'backlog.config.yml');
  checkStorage(project, backlogPath);
  for (const dir of [
    'config.yml',
    'config.yaml',
    'tasks',
    'drafts',
    'completed',
    'archive',
    'docs',
    'decisions',
    'milestones',
    '.locks',
  ])
    checkStorage(backlogPath, dir);
  const archive = join(backlogPath, 'archive');
  for (const dir of ['tasks', 'drafts', 'docs', 'decisions', 'milestones'])
    checkStorage(archive, dir);
}
