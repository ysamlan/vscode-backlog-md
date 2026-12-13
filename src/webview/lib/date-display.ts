/**
 * Date display utilities for webview components.
 *
 * Stored values are read the way upstream Backlog.md v1.57.4 reads them (see
 * core/utcTimestamp.ts): explicit-UTC timestamps, legacy timezone-less times (UTC), and
 * calendar dates. Times are shown in the viewer's local time; calendar dates are shown as the
 * same day everywhere.
 */
import { hasStoredTime, parseStoredUtcDate } from '../../core/utcTimestamp';

export { parseStoredUtcDate };

export function formatStoredUtcDateForDisplay(dateStr: string): string {
  const parsed = parseStoredUtcDate(dateStr);
  if (!parsed) return dateStr;

  if (hasStoredTime(dateStr)) {
    return parsed.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  return parsed.toLocaleDateString(undefined, { timeZone: 'UTC' });
}
