import type { DocumentAliasUse, DocumentPath } from "./config-documents.js";

/**
 * The variable definitions of a YAML file, grouped by the part of the file they reach (their
 * scope). An alias whose node an earlier place gives (config-documents.ts, ADR-048) links that
 * place to its own: the definitions given there also reach the alias's part of the file
 * (`env: *step_env` on a later step, `<<: *base` on a later job), as references to the groups of
 * the place, never as copies, so each alias costs the groups of its node, not its definitions.
 */

/** A definition with the path of its value and the scope it reaches. */
export interface PlacedDefinition {
  readonly path: DocumentPath;
  readonly scope: DocumentPath;
  /** Where the value is written, for the order of the definitions. */
  readonly start: number;
}

/** Definitions that reach one scope, and where they are given in the text. */
export interface DefinitionGroup<T> {
  readonly scope: DocumentPath;
  readonly definitions: readonly T[];
  readonly position: number;
}

const ABOVE = "above";

/** A path up to its last list item: the scope of a map that is no list item is the file's. */
function listItemScope(path: DocumentPath): DocumentPath {
  return path.slice(0, path.findLastIndex((part) => typeof part === "number") + 1);
}

const startsWith = (path: DocumentPath, prefix: DocumentPath): boolean =>
  prefix.length <= path.length && prefix.every((part, at) => path[at] === part);

/** The definitions of each scope, in the order of the text. */
function ownGroups<T extends PlacedDefinition>(definitions: readonly T[]): DefinitionGroup<T>[] {
  const groups = new Map<string, { scope: DocumentPath; definitions: T[]; position: number }>();
  for (const definition of definitions) {
    const key = JSON.stringify(definition.scope);
    const group = groups.get(key) ?? { scope: definition.scope, definitions: [], position: 0 };
    group.definitions.push(definition);
    group.position = group.definitions.length === 1 ? definition.start : group.position;
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** The definitions below each given place of `links`, by the place as text, in one walk. */
function definitionsUnder<T extends PlacedDefinition>(
  definitions: readonly T[],
  links: readonly DocumentAliasUse[],
): Map<string, T[]> {
  const under = new Map(links.map((link) => [JSON.stringify(link.given), [] as T[]]));
  for (const definition of definitions) {
    for (let end = 0; end <= definition.path.length; end++) {
      under.get(JSON.stringify(definition.path.slice(0, end)))?.push(definition);
    }
  }
  return under;
}

/**
 * The definitions below a given place, by their scope relative to it: those whose scope is
 * inside the place (a list item of the node) keep it, the others reach the alias's own scope.
 */
function relativeGroups<T extends PlacedDefinition>(
  definitions: readonly T[],
  given: DocumentPath,
): Map<string, { relative: DocumentPath; definitions: T[] }> {
  const groups = new Map<string, { relative: DocumentPath; definitions: T[] }>();
  for (const definition of definitions) {
    const isInside = definition.scope.length > given.length && startsWith(definition.scope, given);
    const relative = isInside ? definition.scope.slice(given.length) : [];
    const key = isInside ? JSON.stringify(relative) : ABOVE;
    const group = groups.get(key) ?? { relative, definitions: [] };
    group.definitions.push(definition);
    groups.set(key, group);
  }
  return groups;
}

/**
 * The groups that each alias reference adds: the groups of its given place, at its scope. The
 * links of one place that reach one scope (the jobs that merge one anchor, whose maps reach the
 * whole file) add its groups once.
 */
function linkedGroups<T extends PlacedDefinition>(
  definitions: readonly T[],
  links: readonly DocumentAliasUse[],
): DefinitionGroup<T>[] {
  const under = definitionsUnder(definitions, links);
  const byGiven = new Map<string, ReturnType<typeof relativeGroups<T>>>();
  const seen = new Set<string>();
  const found: DefinitionGroup<T>[] = [];
  for (const link of links) {
    const given = JSON.stringify(link.given);
    const groups = byGiven.get(given) ?? relativeGroups(under.get(given) ?? [], link.given);
    byGiven.set(given, groups);
    for (const [kind, group] of groups) {
      const scope = kind === ABOVE ? listItemScope(link.path) : [...link.path, ...group.relative];
      const key = JSON.stringify([scope, given, kind]);
      if (!seen.has(key)) {
        seen.add(key);
        found.push({ scope, definitions: group.definitions, position: link.start });
      }
    }
  }
  return found;
}

/** The groups of the definitions of a file and of its alias references, by scope. */
export function definitionGroups<T extends PlacedDefinition>(
  definitions: readonly T[],
  links: readonly DocumentAliasUse[],
): ReadonlyMap<string, readonly DefinitionGroup<T>[]> {
  const byScope = new Map<string, DefinitionGroup<T>[]>();
  for (const group of [...ownGroups(definitions), ...linkedGroups(definitions, links)]) {
    const key = JSON.stringify(group.scope);
    const groups = byScope.get(key) ?? [];
    groups.push(group);
    byScope.set(key, groups);
  }
  return byScope;
}

/** The groups that reach a value at `path`: those of each scope its path starts with. */
export function reachingGroups<T>(
  byScope: ReadonlyMap<string, readonly DefinitionGroup<T>[]>,
  path: DocumentPath,
): DefinitionGroup<T>[] {
  const found: DefinitionGroup<T>[] = [];
  for (let end = 0; end <= path.length; end++) {
    found.push(...(byScope.get(JSON.stringify(path.slice(0, end))) ?? []));
  }
  return found.sort((first, second) => first.position - second.position);
}
