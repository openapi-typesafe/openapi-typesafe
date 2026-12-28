import { composeIncludes, serviceValues } from "../domain/compose-includes.js";
import { containerServices, fileExtensions } from "../domain/compose-services.js";
import type { DocumentValue } from "../domain/config-documents.js";
import { graphComponents } from "../domain/graph-components.js";
import { appendAll } from "../domain/list-append.js";
import type { IncludeProblem } from "../domain/migration-findings.js";
import { referencedProjectPath } from "../domain/relative-references.js";
import type { FileLink } from "./linked-files.js";
import { baseName } from "./project-file-names.js";

/**
 * The Compose files that a project merges. `docker compose` merges the Compose files of a folder
 * that it is given (`compose.yaml` with `compose.override.yaml` by default, any of them with
 * `-f`), and the files that a top-level `include` names, also those that an include's `path`
 * list merges. The tool does not know which files a command merges, so each Compose file may be
 * merged with every other one of its folder, and with the files they include. A service that two
 * merged files give an entrypoint or a command runs a container that neither file shows alone.
 * The file that a service's `extends` names gives it keys too: it is linked to the file, and read
 * as a Compose file whatever its name.
 */

/** What a Compose file is read with: the services others complete, and its includes. */
export interface ComposeFileReading {
  readonly outsideServices: ReadonlySet<string>;
  readonly includedServices: ReadonlySet<string>;
  readonly unreadIncludes: ReadonlyMap<string, IncludeProblem>;
}

export interface ComposeReach {
  readonly readings: ReadonlyMap<string, ComposeFileReading>;
  /** The files that an include or an `extends` reads: Compose files whatever their name. */
  readonly includedFiles: ReadonlySet<string>;
  /** The files that one `docker compose` run may read together (linked-files.ts). */
  readonly links: readonly FileLink[];
}

/** How the planner reads the project's files. */
export interface ComposeSource {
  readonly listed: ReadonlySet<string>;
  /** The values of a YAML file where they are used; none when it does not parse. */
  valuesOf(path: string): Promise<readonly DocumentValue[]>;
  /** Whether the text of a file may have a top-level `include` or an `extends`, unparsed. */
  mayLink(path: string): Promise<boolean>;
}

/** One include of a file: the path as written, and the project file it names. */
interface IncludeEdge {
  readonly written: string;
  readonly target: string;
}

/** The Compose files read, the includes between them, and those that were not read. */
interface ReadFiles {
  readonly values: Map<string, readonly DocumentValue[]>;
  readonly edges: Map<string, IncludeEdge[]>;
  readonly unread: Map<string, Map<string, IncludeProblem>>;
  /** The files of each include whose `path` lists several, which Compose merges. */
  readonly groups: string[][];
  /** The project files that the `extends` of each file's services name. */
  readonly extended: Map<string, string[]>;
  /**
   * The services of each file that a service of another file extends and gives an entrypoint or
   * a command: their containers run with keys of both files, as merged ones do.
   */
  readonly extendedServices: Map<string, Set<string>>;
}

const folderOf = (path: string): string => path.slice(0, path.length - baseName(path).length);

/** The Compose files of `paths` that share their folder with another one, which it may merge. */
export function mergedComposeFiles(paths: readonly string[]): string[] {
  return paths.filter((path) =>
    paths.some((other) => other !== path && folderOf(other) === folderOf(path)),
  );
}

/** The project file an include path names, or undefined for one the tool cannot read. */
function includedPath(from: string, written: string, listed: ReadonlySet<string>) {
  // A path with a variable (`${DIR}/a.yaml`) names no listed file as written, so it is not read.
  const path = referencedProjectPath(from, written);
  return path !== undefined && listed.has(path) ? path : undefined;
}

/** Reads the includes of one file: the files they name, or why they were not read. */
function readIncludes(path: string, found: ReadFiles, listed: ReadonlySet<string>): string[] {
  const edges: IncludeEdge[] = [];
  const unread = new Map<string, IncludeProblem>();
  for (const entry of composeIncludes(found.values.get(path) ?? [])) {
    const targets = entry.flatMap(({ value: written }) => {
      const target = includedPath(path, written, listed);
      if (target === undefined) {
        unread.set(written, "not-in-project");
      }
      return target === undefined ? [] : [{ written, target }];
    });
    appendAll(edges, targets);
    appendAll(found.groups, targets.length > 1 ? [targets.map(({ target }) => target)] : []);
  }
  found.edges.set(path, edges);
  found.unread.set(path, unread);
  return edges.map(({ target }) => target);
}

/** The project files that the `extends` of a file's services name. */
function readExtends(path: string, found: ReadFiles, listed: ReadonlySet<string>): string[] {
  const targets: string[] = [];
  const values = found.values.get(path) ?? [];
  const completing = containerServices(values);
  for (const { name, file, service } of fileExtensions(values)) {
    const target = includedPath(path, file, listed);
    appendAll(targets, target === undefined ? [] : [target]);
    if (target !== undefined && service !== undefined && completing.has(name)) {
      const services = found.extendedServices.get(target) ?? new Set<string>();
      found.extendedServices.set(target, services.add(service));
    }
  }
  found.extended.set(path, targets);
  return targets;
}

/** The Compose files of `roots` and every file their includes and `extends` reach, read once. */
async function readFiles(roots: readonly string[], source: ComposeSource): Promise<ReadFiles> {
  const found: ReadFiles = {
    ...{ values: new Map(), edges: new Map(), unread: new Map() },
    ...{ groups: [], extended: new Map(), extendedServices: new Map() },
  };
  const pending = [...roots];
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    if (!found.values.has(path)) {
      found.values.set(path, await source.valuesOf(path));
      appendAll(pending, readIncludes(path, found, source.listed));
      appendAll(pending, readExtends(path, found, source.listed));
    }
  }
  return found;
}

/** The service names that a Compose file defines. */
const ownServices = (path: string, found: ReadFiles): string[] => [
  ...serviceValues(found.values.get(path) ?? []).keys(),
];

/** The project files that a file's includes name. */
const includeTargets = (path: string, found: ReadFiles): string[] =>
  (found.edges.get(path) ?? []).map(({ target }) => target);

/** Records each include between files of one cycle (a file that leads back to itself). */
function markCycles(found: ReadFiles, componentOf: ReadonlyMap<string, number>): void {
  for (const [path, edges] of found.edges) {
    for (const { written, target } of edges) {
      if (componentOf.get(path) === componentOf.get(target)) {
        found.unread.get(path)?.set(written, "cycle");
      }
    }
  }
}

/** The services of the files that a component reaches outside itself, given those of later ones. */
function servicesBelow(members: readonly string[], index: number, graph: IncludeGraph) {
  const services = new Set<string>();
  for (const target of members.flatMap((member) => includeTargets(member, graph.found))) {
    const other = graph.componentOf.get(target) as number;
    if (other !== index) {
      const reached = [...ownServices(target, graph.found), ...(graph.below[other] ?? [])];
      for (const name of reached) {
        services.add(name);
      }
    }
  }
  return services;
}

/** The includes as a graph of components, and the services below each component. */
interface IncludeGraph {
  readonly found: ReadFiles;
  readonly componentOf: ReadonlyMap<string, number>;
  readonly below: Set<string>[];
}

/**
 * The services that the files each file includes define, through their own includes too: those
 * of every file it reaches but itself. An include that leads back to a file on the way is a
 * cycle, recorded as not read. The files are read as components of the include graph, each
 * once, so a chain of includes as long as the project costs one walk.
 */
function includedServicesOf(found: ReadFiles): Map<string, Set<string>> {
  const targetsOf = (path: string): string[] => includeTargets(path, found);
  const { components, componentOf } = graphComponents(found.values.keys(), targetsOf);
  markCycles(found, componentOf);
  const graph: IncludeGraph = { found, componentOf, below: [] };
  components.forEach((members, index) => {
    graph.below[index] = servicesBelow(members, index, graph);
  });
  const result = new Map<string, Set<string>>();
  components.forEach((members, index) => {
    const counts = memberServiceCounts(members, found);
    for (const path of members) {
      const own = new Set(ownServices(path, found));
      const others = [...counts].filter(([name, count]) => count > (own.has(name) ? 1 : 0));
      result.set(path, new Set([...(graph.below[index] ?? []), ...others.map(([name]) => name)]));
    }
  });
  return result;
}

/**
 * How many members of a component define each service. A member gets the services of the other
 * members from these counts, so a cycle of many files is not read once per member.
 */
function memberServiceCounts(members: readonly string[], found: ReadFiles): Map<string, number> {
  const counts = new Map<string, number>();
  for (const name of members.flatMap((member) => ownServices(member, found))) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/** The files that a file includes, through their own includes too. */
function includedFiles(path: string, found: ReadFiles): Set<string> {
  const seen = new Set<string>();
  const pending: string[] = [];
  // A chain of includes is as long as the project: an explicit stack, not the call stack.
  for (let next: string | undefined = path; next !== undefined; next = pending.pop()) {
    for (const { target } of found.edges.get(next) ?? []) {
      if (!seen.has(target)) {
        seen.add(target);
        pending.push(target);
      }
    }
  }
  return seen;
}

/** The sets of files that may be merged: a folder's files, or an include's `path` list. */
function mergedSets(composePaths: readonly string[], found: ReadFiles): Set<string>[] {
  const byFolder = new Map<string, string[]>();
  for (const path of mergedComposeFiles(composePaths)) {
    byFolder.set(folderOf(path), [...(byFolder.get(folderOf(path)) ?? []), path]);
  }
  return [...byFolder.values(), ...found.groups].map(
    (members) => new Set(members.flatMap((member) => [member, ...includedFiles(member, found)])),
  );
}

/** The container services of a file that another file of one of its merged sets also sets. */
function outsideServices(path: string, sets: readonly Set<string>[], found: ReadFiles) {
  const servicesOf = (file: string) => containerServices(found.values.get(file) ?? []);
  const others = sets
    .filter((set) => set.has(path))
    .flatMap((set) => [...set].filter((other) => other !== path))
    .map(servicesOf);
  const extended = found.extendedServices.get(path) ?? new Set<string>();
  const isOutside = (name: string): boolean =>
    extended.has(name) || others.some((set) => set.has(name));
  return new Set([...servicesOf(path)].filter(isOutside));
}

/** The files that one run may read together: a merged set, an include, an `extends`. */
function composeLinks(sets: readonly Set<string>[], found: ReadFiles): FileLink[] {
  const merged = sets.flatMap((set) => {
    const [first, ...others] = [...set];
    return others.map((other): FileLink => [first as string, other]);
  });
  const included = [...found.edges].flatMap(([path, edges]) =>
    edges.map(({ target }): FileLink => [path, target]),
  );
  const extended = [...found.extended].flatMap(([path, targets]) =>
    targets.map((target): FileLink => [path, target]),
  );
  return [...merged, ...included, ...extended];
}

/** What the Compose files of a project give each other. */
export async function planComposeReach(
  composePaths: readonly string[],
  source: ComposeSource,
): Promise<ComposeReach> {
  const including: string[] = [];
  for (const path of composePaths) {
    appendAll(including, (await source.mayLink(path)) ? [path] : []);
  }
  const roots = [...new Set([...mergedComposeFiles(composePaths), ...including])];
  const found = await readFiles(roots, source);
  const sets = mergedSets(composePaths, found);
  const readings = new Map<string, ComposeFileReading>();
  const included = includedServicesOf(found);
  for (const path of found.values.keys()) {
    readings.set(path, {
      outsideServices: outsideServices(path, sets, found),
      includedServices: included.get(path) ?? new Set(),
      unreadIncludes: found.unread.get(path) ?? new Map(),
    });
  }
  const reached = [...found.values.keys()].filter((path) => !composePaths.includes(path));
  return { readings, includedFiles: new Set(reached), links: composeLinks(sets, found) };
}
