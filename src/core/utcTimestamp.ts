/**
 * Stored dates, as upstream Backlog.md v1.57.4 writes and reads them
 * (`src/utils/utc-timestamp.ts`, `src/utils/due-date.ts`).
 *
 * `created_date` / `updated_date` are written as explicit UTC to the second
 * (`2026-11-20T23:18:43Z`). Older values without a timezone (`2026-11-20 23:18`) mean UTC on
 * every host, and are rewritten in the new form on the next save. A calendar date
 * (`2026-11-20`) stays a date. Shared by the extension host and the webviews.
 */

/** The current time (or `date`) as stored UTC to the second. */
export function formatUtcTimestamp(date = new Date()): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

/** Read a stored instant. Values without a timezone mean UTC. Returns null when unreadable. */
export function parseStoredUtcDate(dateStr: string | undefined): Date | null {
  const match = (dateStr ?? '')
    .trim()
    .match(
      /^(\d{4})-(\d{2})-(\d{2})(?:(?:T|[ \t]+)(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?[ \t]*(Z|[+-]\d{2}:?\d{2})?)?$/i
    );
  if (!match) return null;
  const [
    ,
    year,
    month,
    day,
    hours = '00',
    minutes = '00',
    seconds = '00',
    fraction = '',
    zone = 'Z',
  ] = match;
  const wallTime = `${year}-${month}-${day}T${hours}:${minutes}:${seconds}${fraction}`;
  const utc = new Date(`${wallTime}Z`);
  // Date rolls values such as February 31 over; reject them.
  if (
    Number.isNaN(utc.getTime()) ||
    utc.getUTCFullYear() !== Number(year) ||
    utc.getUTCMonth() + 1 !== Number(month) ||
    utc.getUTCDate() !== Number(day) ||
    utc.getUTCHours() !== Number(hours) ||
    utc.getUTCMinutes() !== Number(minutes) ||
    utc.getUTCSeconds() !== Number(seconds)
  ) {
    return null;
  }
  if (zone.toUpperCase() === 'Z') return utc;
  const offset = zone.replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const date = new Date(`${wallTime}${offset}`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Whether a stored value carries a time of day (and is not only a calendar date). */
export function hasStoredTime(value: string): boolean {
  return value.includes(':');
}

/** Normalize a stored time on write. A calendar date or an unreadable value keeps its meaning. */
export function normalizeStoredTimestamp(value: string): string {
  if (!hasStoredTime(value)) return value;
  const instant = parseStoredUtcDate(value);
  return instant ? formatUtcTimestamp(instant) : value;
}

/** Milliseconds since the epoch for a stored date, or 0 when it is missing or unreadable. */
export function storedDateTime(value: string | undefined): number {
  return parseStoredUtcDate(value)?.getTime() ?? 0;
}

function compareTimesDesc(aId: string, aTime: number, bId: string, bTime: number): number {
  if (!aTime && !bTime) return aId.localeCompare(bId);
  if (!aTime) return 1;
  if (!bTime) return -1;
  return bTime - aTime;
}

type DatedTask = { id: string; updatedAt?: string; createdAt?: string };

/** When a task last changed: `updatedAt`, or `createdAt` for a task never edited (upstream lanes.ts). */
function lastChanged(task: DatedTask): number {
  return storedDateTime(task.updatedAt || task.createdAt);
}

/**
 * Most recently changed first (`updatedAt`, else `createdAt`), by instant, so legacy and UTC
 * values sort together. Tasks without a readable date go last, ordered by ID.
 */
export function compareUpdatedDesc(a: DatedTask, b: DatedTask): number {
  return compareTimesDesc(a.id, lastChanged(a), b.id, lastChanged(b));
}

/**
 * A completed-status column, as upstream's sortTasksForStatus orders it: tasks with an ordinal
 * first, by ordinal, so a drag within the column sticks; then by compareUpdatedDesc. Parses
 * each date once.
 */
export function sortCompletedTasks<T extends DatedTask & { ordinal?: number }>(tasks: T[]): T[] {
  return tasks
    .map((task) => ({ task, time: lastChanged(task) }))
    .sort((a, b) => {
      const aOrdinal = a.task.ordinal;
      const bOrdinal = b.task.ordinal;
      if (aOrdinal !== undefined && bOrdinal === undefined) return -1;
      if (aOrdinal === undefined && bOrdinal !== undefined) return 1;
      if (aOrdinal !== undefined && bOrdinal !== undefined && aOrdinal !== bOrdinal) {
        return aOrdinal - bOrdinal;
      }
      return compareTimesDesc(a.task.id, a.time, b.task.id, b.time);
    })
    .map(({ task }) => task);
}

// A due date names a day. An older value that carries a time keeps its day, but the time and
// offset must still be real.
const DUE_DATE_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:(?:0\d|1[0-3]):?[0-5]\d|14:?00))?)?$/;

/**
 * Normalize a due date to `YYYY-MM-DD`, as upstream's normalizeDueDate. Empty means none
 * (undefined). Throws on a value that is not a real day.
 */
export function normalizeDueDate(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const input =
    value instanceof Date && !Number.isNaN(value.getTime())
      ? value.toISOString().slice(0, 10)
      : String(value).trim();
  if (!input) return undefined;
  const match = input.match(DUE_DATE_PATTERN);
  const invalid = () =>
    new Error('Due date must be a date in YYYY-MM-DD format (for example, 2026-08-10).');
  if (!match) throw invalid();
  const [, year, month, day] = match;
  // setUTCFullYear, not Date.UTC, which reads years 0-99 as 1900-1999
  const check = new Date(0);
  check.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  if (
    check.getUTCFullYear() !== Number(year) ||
    check.getUTCMonth() !== Number(month) - 1 ||
    check.getUTCDate() !== Number(day)
  ) {
    throw invalid();
  }
  return `${year}-${month}-${day}`;
}
