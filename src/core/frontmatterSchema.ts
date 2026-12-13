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
