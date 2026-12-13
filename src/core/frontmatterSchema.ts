import * as yaml from 'js-yaml';

// js-yaml 4 exports its built-in types as `types`; @types/js-yaml does not declare it.
const types = (yaml as unknown as { types: Record<string, yaml.Type> }).types;

/**
 * The `!!timestamp` tag, read as the string written. Upstream Backlog.md v1.57.4 keeps a
 * record's date fields as their source text (frontmatter.ts parseFrontmatter), including an
 * explicitly tagged `created_date: !!timestamp 2026-10-19T00:00:00Z`.
 */
const timestampAsString = new yaml.Type('tag:yaml.org,2002:timestamp', {
  kind: 'scalar',
  resolve: (data: unknown) => types.timestamp.resolve(data),
  construct: (data: string) => data,
});

/**
 * Schema for reading record frontmatter: js-yaml's default schema, except that an unquoted
 * date stays a string instead of becoming a Date. Explicit tags the default schema accepts
 * (`!!timestamp`, `!!binary`, `!!set`, …) and `<<` merge keys still work.
 */
export const FRONTMATTER_SCHEMA = yaml.CORE_SCHEMA.extend({
  implicit: [types.merge],
  explicit: [types.binary, types.omap, types.pairs, types.set, timestampAsString],
});

/**
 * Schema for reading frontmatter that will be written back. Only tags the writer can write
 * back unchanged are accepted: a tagged `!!timestamp` on a record's own date field (rewritten
 * as the plain quoted string upstream also writes). Any other explicit tag (`!!set`,
 * `!!binary`, a custom `!tag`) fails to load, so the file is refused rather than silently
 * changed. See hasForeignTimestampTag for `!!timestamp` elsewhere.
 */
export const REWRITE_SCHEMA = yaml.CORE_SCHEMA.extend({
  implicit: [types.merge],
  explicit: [timestampAsString],
});

/** Date fields a record owns, whose `!!timestamp` tag upstream drops on write. */
const OWNED_DATE_FIELDS = new Set(['created_date', 'updated_date', 'date', 'due_date']);

/**
 * Whether `source` tags a value as `!!timestamp` anywhere but a top-level owned date field.
 * Writing such a value back would turn it into a plain string.
 */
export function hasForeignTimestampTag(source: string): boolean {
  const tags = source.match(/!!timestamp\b/g)?.length ?? 0;
  if (tags === 0) return false;
  const owned = [...source.matchAll(/^([a-z_]+):[ \t]*!!timestamp\b/gm)].filter((match) =>
    OWNED_DATE_FIELDS.has(match[1])
  ).length;
  return tags > owned;
}
