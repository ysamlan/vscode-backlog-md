import { configText } from './types';
/**
 * Task priorities, as upstream Backlog.md v1.57.4 (`src/utils/priority-config.ts`): config.yml
 * `priorities` lists them highest first, in any words; a task stores the lowercased value.
 * With none configured the list is High, Medium, Low.
 */

export interface PriorityOption {
  /** As written in config.yml, whitespace collapsed: shown in menus. */
  label: string;
  /** Lowercased: what a task file stores. */
  value: string;
}

export const DEFAULT_PRIORITY_OPTIONS: readonly PriorityOption[] = [
  { label: 'High', value: 'high' },
  { label: 'Medium', value: 'medium' },
  { label: 'Low', value: 'low' },
];

/** Trim, collapse whitespace and lowercase; undefined for an empty value. */
export function normalizePriorityValue(value: unknown): string | undefined {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return normalized.length > 0 ? normalized : undefined;
}

/**
 * The configured priorities, highest first, without duplicates; the defaults when none are, or
 * when config.yml `priorities` is not a list.
 */
export function getPriorityOptions(configured?: unknown): PriorityOption[] {
  const options: PriorityOption[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(configured) ? configured : []) {
    const label = configText(entry).trim().replace(/\s+/g, ' ');
    const value = normalizePriorityValue(label);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    options.push({ label, value });
  }
  return options.length > 0 ? options : DEFAULT_PRIORITY_OPTIONS.map((option) => ({ ...option }));
}

/** The configured label for a priority; a priority not in `options` is title-cased. */
export function formatPriorityLabel(value: unknown, options?: readonly PriorityOption[]): string {
  const normalized = normalizePriorityValue(value);
  if (!normalized) return '';
  const option = options?.find((o) => o.value === normalized);
  if (option) return option.label;
  return normalized
    .split(' ')
    .map((part) => (part ? `${part.charAt(0).toUpperCase()}${part.slice(1)}` : ''))
    .join(' ');
}

/**
 * A sort-weight function for `options` (the defaults when omitted): the highest priority weighs
 * the most, and a priority not among them, or none, weighs 0. Build it once per sort.
 */
export function priorityRanker(
  options: readonly PriorityOption[] = DEFAULT_PRIORITY_OPTIONS
): (value: unknown) => number {
  const ranks = new Map(options.map((option, index) => [option.value, options.length - index]));
  return (value) => ranks.get(normalizePriorityValue(value) ?? '') ?? 0;
}

/**
 * A priority sent by a webview control: '' clears it (returns ''), a configured priority sets
 * it (returns the stored form), and anything else is ignored (undefined).
 */
export function resolvePriorityUpdate(value: unknown, configured?: unknown): string | undefined {
  if (value === '') return '';
  const normalized = normalizePriorityValue(value);
  if (!normalized) return undefined;
  return getPriorityOptions(configured).some((option) => option.value === normalized)
    ? normalized
    : undefined;
}

/**
 * Choices for a priority menu or breakdown: `options`, then each of `extra` that is not among
 * them, so a priority a file holds but config does not list still shows.
 */
export function priorityMenuOptions(
  options: readonly PriorityOption[],
  ...extra: (string | undefined)[]
): PriorityOption[] {
  const result = [...options];
  for (const raw of extra) {
    const value = normalizePriorityValue(raw);
    if (value && !result.some((option) => option.value === value)) {
      result.push({ label: formatPriorityLabel(value), value });
    }
  }
  return result;
}

/** A CSS class fragment for a priority value: `very high` becomes `very-high`. */
export function priorityClassName(value: string): string {
  return (normalizePriorityValue(value) ?? '').replace(/[^a-z0-9]+/g, '-');
}
