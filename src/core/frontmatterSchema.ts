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

/** A value written with an explicit `!!timestamp` tag, kept apart so the writer can find it. */
export class TaggedTimestamp {
  constructor(readonly value: string) {}

  // js-yaml turns a mapping key into a string, a plain object as '[object Object]'. Naming the
  // class keeps it from counting as a plain object, so the key goes through toString, which
  // fails the load: a tagged key can't be written back, so the file is refused, not changed.
  get [Symbol.toStringTag](): string {
    return 'TaggedTimestamp';
  }

  toString(): string {
    throw new Error('A tagged timestamp used as a mapping key cannot be written back.');
  }
}

/**
 * Schema for reading frontmatter that will be written back: like FRONTMATTER_SCHEMA, but it
 * accepts only the explicit tag the writer can handle, `!!timestamp` (in any spelling), read
 * as a TaggedTimestamp. Any other explicit tag (`!!set`, `!!binary`, a custom `!tag`) fails
 * to load, so the file is refused rather than silently changed.
 */
export const REWRITE_SCHEMA = yaml.CORE_SCHEMA.extend({
  implicit: [types.merge],
  explicit: [
    new yaml.Type('tag:yaml.org,2002:timestamp', {
      kind: 'scalar',
      resolve: (data: unknown) => types.timestamp.resolve(data),
      construct: (data: string) => new TaggedTimestamp(data),
      instanceOf: TaggedTimestamp,
    }),
  ],
});

/**
 * Turn the tagged timestamps on `dateFields` (top-level fields the record owns, which
 * upstream writes as plain quoted strings) into strings. Returns false when a tagged
 * timestamp sits anywhere else: writing it back would change its type.
 */
export function untagOwnedTimestamps(
  frontmatter: Record<string, unknown>,
  dateFields: ReadonlySet<string>
): boolean {
  for (const key of dateFields) {
    const value = frontmatter[key];
    if (value instanceof TaggedTimestamp) frontmatter[key] = value.value;
  }
  const seen = new Set<unknown>();
  const clean = (value: unknown): boolean => {
    if (value instanceof TaggedTimestamp) return false;
    if (value === null || typeof value !== 'object' || seen.has(value)) return true;
    seen.add(value);
    return Object.values(value).every(clean);
  };
  return clean(frontmatter);
}
