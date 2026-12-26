import { onlyRunsFile } from "../domain/shell-policy/file-runs.js";
import type { FunctionCallers } from "../domain/shell-policy/function-caller-events.js";
import { CallerReading, functionCallers } from "../domain/shell-policy/function-callers.js";
import type { SourceSite } from "../domain/shell-policy/shell-effects.js";
import { definesFunction } from "../domain/shell-policy/sourced-functions.js";
import type { YamlCaller } from "../domain/yaml-callers.js";
import { isShellScriptPath } from "./project-file-names.js";
import { lastSegment } from "./segment-index.js";
import { type CallerNode, SourcedCallerGraph } from "./sourced-caller-graph.js";
import { readingFile } from "./tool-bugs.js";

/**
 * The callers of the functions of the project's sourced files (ADR-048): a function of a
 * sourced file runs where a script that sources the file calls it, so its body reads what
 * reaches those calls, when the tool sees every caller. It does where each project file that
 * names the sourced file (by its last path segment) is a script that sources it and that the
 * plan reads, and the same holds for those scripts, up their chain of sources: then no other
 * file can bring the function into a shell. A CI file whose commands are all that name it (a
 * step's `. ./lib.sh && gen`) gives those commands as callers (yaml-callers.ts); a script that
 * only runs a file of the chain (`bash scripts/b.sh`) starts a shell of its own, so it calls
 * none of its functions (file-runs.ts); any other file
 * that names one (a package.json script) leaves the callers unknown, as before.
 */

/**
 * Documents, which no shell runs: a README that names `. ./lib.sh` shows a user a command, and
 * brings no function into a shell the tool does not read.
 */
const DOCUMENT_EXTENSIONS = [".md", ".markdown", ".mdx", ".rst", ".adoc", ".txt"];

const isDocument = (path: string): boolean =>
  DOCUMENT_EXTENSIONS.some((extension) => path.toLowerCase().endsWith(extension));

/** A file at the project's root: a CI command runs there, so its folders are the root's. */
const PROJECT_ROOT_FILE = "";

/** What the plan read: the texts, which file sources which, and the files that name a file. */
export interface SourcingGraph {
  readonly texts: ReadonlyMap<string, string>;
  /** The files that source a file, by the paths a source of theirs may name. */
  readonly sourcersOf: (path: string) => ReadonlySet<string>;
  /** The project files whose text holds a segment, read once all are read. */
  readonly namingFiles: (segment: string) => readonly string[];
  /** The commands of a CI file that name a segment, or undefined where it names it otherwise. */
  readonly ciCallers?: (file: string, segment: string) => readonly YamlCaller[] | undefined;
}

/** The commands of a naming file that is a CI file, or undefined for another file. */
const commandsOf = (graph: SourcingGraph, file: string, segment: string) =>
  graph.ciCallers?.(file, segment);

/** Whether a naming file is a script that only runs the file in a shell of its own. */
function isRunOnly(graph: SourcingGraph, file: string, segment: string): boolean {
  const text = graph.texts.get(file);
  return (
    text !== undefined &&
    isShellScriptPath(file) &&
    readingFile(file, () => onlyRunsFile(text, segment))
  );
}

/**
 * One file of the graph: the files that source it, and the CI commands among the other files
 * that name it; a file that names it otherwise makes its callers unknown.
 */
function callerNode(path: string, graph: SourcingGraph): CallerNode {
  const sourcers = graph.sourcersOf(path);
  const segment = lastSegment(path);
  const naming = graph.namingFiles(segment).filter((file) => file !== path && !isDocument(file));
  const others = naming.filter(
    (file) => (!sourcers.has(file) || !graph.texts.has(file)) && !isRunOnly(graph, file, segment),
  );
  const found = others.map((file) => commandsOf(graph, file, segment));
  const commands = found.flatMap((one) => one ?? []);
  return { sourcers: [...sourcers], commands, isKnown: found.every((one) => one !== undefined) };
}

/** A file's site with the known callers of its functions, where they are all known. */
export const withCallers = (site: SourceSite, callers: FunctionCallers | undefined): SourceSite =>
  callers === undefined ? site : { ...site, callers };

/**
 * The callers of the functions of each sourced file whose callers are all known; a file that
 * defines no function needs none. The graph above the files is read once (sourced-caller-graph
 * .ts), and a script once however many files it sources.
 */
export function sourcedFunctionCallers(
  sourced: ReadonlySet<string>,
  graph: SourcingGraph,
  siteOf: (path: string) => SourceSite,
): ReadonlyMap<string, FunctionCallers> {
  const callerGraph = new SourcedCallerGraph(sourced, {
    nodeOf: (path) => callerNode(path, graph),
    scriptOf: (path) =>
      new CallerReading({ text: graph.texts.get(path) ?? "", site: siteOf(path) }),
    commandOf: (command) => new CallerReading({ ...command, site: siteOf(PROJECT_ROOT_FILE) }),
  });
  const callers = new Map<string, FunctionCallers>();
  for (const path of sourced) {
    const text = graph.texts.get(path);
    const isCalled = text !== undefined && definesFunction(text) && callerGraph.hasCallers(path);
    if (isCalled && callerGraph.isKnown(path)) {
      callers.set(
        path,
        functionCallers((name) => callerGraph.callersOf(path, name)),
      );
    }
  }
  return callers;
}
