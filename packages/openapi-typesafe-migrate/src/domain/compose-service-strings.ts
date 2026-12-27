import {
  type DocumentAliasUse,
  type DocumentValue,
  isAliasUse,
  isDocumentString,
} from "./config-documents.js";
import type { DocumentPath, DocumentString } from "./config-tree.js";

/**
 * The strings of the services of a Compose file at the keys Compose reads them (round 20). A
 * node that an alias uses (`build: *b`, `<<: *common`) gives its strings at the place of the
 * alias, where the walk gives them only once per use class (config-documents.ts): a later alias
 * names where they are given. The strings are grouped so that each is read once per group, not
 * once per service: a group holds the services that write them, or that use one given node at
 * one key, and its strings at their keys below the service. A merge key's values are keys of the
 * map that holds it, so `<<` is no key. Each string keeps the offsets where it is written, so a
 * step names the value as the file writes it. Groups of aliases come first, so a service's own
 * value, which Compose prefers to a merged one, is read last.
 */

const SERVICES_KEY = "services";
/** A YAML merge key: the keys of the map it uses are keys of the map it is in. */
const MERGE_KEY = "<<";
/** Joins the keys of a path into one lookup key; no key of a document holds this character. */
const PATH_JOINER = "\u0000";
/** The keys of a service's own path: `services` and the service's name. */
const SERVICE_DEPTH = 2;

/** A string with its keys below the service that reads it. */
export interface ServiceString {
  readonly value: DocumentString;
  readonly key: DocumentPath;
}

/** Services that read the same strings at the same keys. */
export interface ServiceStringGroup {
  readonly services: readonly string[];
  readonly strings: readonly ServiceString[];
}

const mergedPath = (path: DocumentPath): DocumentPath => path.filter((key) => key !== MERGE_KEY);

const keyOf = (path: DocumentPath): string => path.join(PATH_JOINER);

/** The service whose keys a merged path is below, or undefined. */
function serviceOf(path: DocumentPath): string | undefined {
  const [top, service] = path;
  return top === SERVICES_KEY && typeof service === "string" ? service : undefined;
}

/** The strings each service writes itself, one group per service. */
function ownGroups(strings: readonly DocumentString[]): ServiceStringGroup[] {
  const byService = new Map<string, ServiceString[]>();
  for (const value of strings) {
    const path = mergedPath(value.path);
    const service = serviceOf(path);
    if (service !== undefined) {
      const own = byService.get(service) ?? [];
      byService.set(service, own);
      own.push({ value, key: path.slice(SERVICE_DEPTH) });
    }
  }
  return [...byService].map(([service, own]) => ({ services: [service], strings: own }));
}

/** The aliases below a service, by the node they use and the keys they are at. */
function aliasClasses(values: readonly DocumentValue[]) {
  const classes = new Map<string, { use: DocumentAliasUse; services: string[] }>();
  for (const use of values.filter(isAliasUse)) {
    const path = mergedPath(use.path);
    const service = serviceOf(path);
    if (service !== undefined) {
      const below = keyOf(path.slice(SERVICE_DEPTH));
      const key = `${keyOf(use.given)}${PATH_JOINER}${PATH_JOINER}${below}`;
      const found = classes.get(key) ?? { use, services: [] };
      classes.set(key, found);
      found.services.push(service);
    }
  }
  return [...classes.values()];
}

/** The strings below each given node that an alias uses, by the node's path. */
function givenStrings(strings: readonly DocumentString[], givens: readonly DocumentPath[]) {
  const byGiven = new Map<string, DocumentString[]>(givens.map((given) => [keyOf(given), []]));
  const lengths = new Set(givens.map(({ length }) => length));
  for (const value of strings) {
    for (const length of lengths) {
      byGiven.get(keyOf(value.path.slice(0, length)))?.push(value);
    }
  }
  return byGiven;
}

/** The strings that aliases give, one group per used node and the keys it is used at. */
function aliasedGroups(strings: readonly DocumentString[], values: readonly DocumentValue[]) {
  const classes = aliasClasses(values);
  const byGiven = givenStrings(
    strings,
    classes.map(({ use }) => use.given),
  );
  return classes.map(({ use, services }): ServiceStringGroup => {
    const below = mergedPath(use.path).slice(SERVICE_DEPTH);
    const given = byGiven.get(keyOf(use.given)) ?? [];
    const keyed = given.map((value) => ({
      value,
      key: mergedPath([...below, ...value.path.slice(use.given.length)]),
    }));
    return { services, strings: keyed };
  });
}

/** The strings of the services, grouped (above): the groups of aliases first, then their own. */
export function serviceStringGroups(values: readonly DocumentValue[]): ServiceStringGroup[] {
  const strings = values.filter(isDocumentString);
  const aliased = values.some(isAliasUse) ? aliasedGroups(strings, values) : [];
  return [...aliased, ...ownGroups(strings)];
}
