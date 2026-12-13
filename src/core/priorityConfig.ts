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

/** The configured priorities, highest first, without duplicates; the defaults when none are. */
export function getPriorityOptions(configured?: readonly unknown[] | null): PriorityOption[] {
  const options: PriorityOption[] = [];
  const seen = new Set<string>();
  for (const entry of configured ?? []) {
    const label = String(entry ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    const value = normalizePriorityValue(label);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    options.push({ label, value });
  }
  return options.length > 0 ? options : DEFAULT_PRIORITY_OPTIONS.map((option) => ({ ...option }));
}

export function getPriorityValues(configured?: readonly unknown[] | null): string[] {
  return getPriorityOptions(configured).map((option) => option.value);
}

/** The stored form of a configured priority, or undefined if the value is not one. */
export function resolvePriorityValue(
  value: unknown,
  configured?: readonly unknown[] | null
): string | undefined {
  const normalized = normalizePriorityValue(value);
  if (!normalized) return undefined;
  return getPriorityValues(configured).includes(normalized) ? normalized : undefined;
}

/** The configured label for a priority; a priority not configured is title-cased. */
export function formatPriorityLabel(
  value: unknown,
  configured?: readonly unknown[] | null
): string {
  const normalized = normalizePriorityValue(value);
  if (!normalized) return '';
  const option = getPriorityOptions(configured).find((o) => o.value === normalized);
  if (option) return option.label;
  return normalized
    .split(' ')
    .map((part) => (part ? `${part.charAt(0).toUpperCase()}${part.slice(1)}` : ''))
    .join(' ');
}

/**
 * Sort weight: the highest configured priority weighs the most, and a priority that is not
 * configured, or none, weighs 0.
 */
export function getPriorityRank(value: unknown, configured?: readonly unknown[] | null): number {
  const normalized = normalizePriorityValue(value);
  if (!normalized) return 0;
  const values = getPriorityValues(configured);
  const index = values.indexOf(normalized);
  return index === -1 ? 0 : values.length - index;
}

/**
 * A priority sent by a webview control: '' or null clears it (returns ''), a configured
 * priority sets it (returns the stored form), and anything else is ignored (undefined).
 */
export function resolvePriorityUpdate(
  value: unknown,
  configured?: readonly unknown[] | null
): string | undefined {
  if (value === '' || value === null) return '';
  return resolvePriorityValue(value, configured);
}

/**
 * Choices for a priority menu: the configured priorities, plus a task's current priority when
 * it is not configured, so the menu shows what the file holds instead of "no priority".
 */
export function priorityMenuOptions(
  configured: readonly PriorityOption[],
  current?: string
): PriorityOption[] {
  const value = normalizePriorityValue(current);
  if (!value || configured.some((option) => option.value === value)) return [...configured];
  return [...configured, { label: formatPriorityLabel(value), value }];
}

/** A CSS class fragment for a priority value: `very high` becomes `very-high`. */
export function priorityClassName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, '-');
}
