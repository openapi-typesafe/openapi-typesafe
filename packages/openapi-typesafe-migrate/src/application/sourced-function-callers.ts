import { onlyRunsFile } from "../domain/shell-policy/file-runs.js";
import type { FunctionCallers } from "../domain/shell-policy/function-caller-events.js";
import { CallerReading, functionCallers } from "../domain/shell-policy/function-callers.js";
import type { SourceSite } from "../domain/shell-policy/shell-effects.js";
import { definesFunction } from "../domain/shell-policy/sourced-functions.js";
import type { YamlCaller } from "../domain/yaml-callers.js";
import { isShellScriptPath } from "./project-file-names.js";
import { lastSegment } from "./segment-index.js";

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

const NONE: Callers = { paths: [], commands: [] };
/** A file at the project's root: a CI command runs there, so its folders are the root's. */
const PROJECT_ROOT_FILE = "";

/** The last segment of a path: what any reference to the file must write. */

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

/** The callers of a file's functions: the scripts that source it, and the CI commands. */
interface Callers {
  readonly paths: readonly string[];
  readonly commands: readonly YamlCaller[];
}

/** The commands of a naming file that is a CI file, or undefined for another file. */
const commandsOf = (graph: SourcingGraph, file: string, segment: string) =>
  graph.ciCallers?.(file, segment);

/** Whether a naming file is a script that only runs the file in a shell of its own. */
function isRunOnly(graph: SourcingGraph, file: string, segment: string): boolean {
  const text = graph.texts.get(file);
  return text !== undefined && isShellScriptPath(file) && onlyRunsFile(text, segment);
}

/** The scripts and CI commands that are all the callers of a file's functions, or undefined. */
function callersOf(path: string, graph: SourcingGraph): Callers | undefined {
  const callers = new Set<string>();
  const commands: YamlCaller[] = [];
  const queue = [path];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const sourcers = graph.sourcersOf(next);
    const segment = lastSegment(next);
    const naming = graph.namingFiles(segment).filter((file) => file !== next && !isDocument(file));
    const others = naming.filter(
      (file) => (!sourcers.has(file) || !graph.texts.has(file)) && !isRunOnly(graph, file, segment),
    );
    const found = others.map((file) => commandsOf(graph, file, segment));
    if (found.some((one) => one === undefined)) {
      return undefined;
    }
    commands.push(...found.flatMap((one) => one ?? []));
    for (const sourcer of sourcers) {
      if (!callers.has(sourcer) && sourcer !== path) {
        callers.add(sourcer);
        queue.push(sourcer);
      }
    }
  }
  return { paths: [...callers], commands };
}

/** A file's site with the known callers of its functions, where they are all known. */
export const withCallers = (site: SourceSite, callers: FunctionCallers | undefined): SourceSite =>
  callers === undefined ? site : { ...site, callers };

/**
 * The callers of the functions of each sourced file whose callers are all known; a file that
 * defines no function needs none.
 */
export function sourcedFunctionCallers(
  sourced: ReadonlySet<string>,
  graph: SourcingGraph,
  siteOf: (path: string) => SourceSite,
): ReadonlyMap<string, FunctionCallers> {
  const callers = new Map<string, FunctionCallers>();
  const readings = new Map<string, CallerReading>();
  const readingOf = (caller: string): CallerReading => {
    const known = readings.get(caller);
    if (known !== undefined) {
      return known;
    }
    const reading = new CallerReading({
      text: graph.texts.get(caller) ?? "",
      site: siteOf(caller),
    });
    readings.set(caller, reading);
    return reading;
  };
  for (const path of sourced) {
    const text = graph.texts.get(path);
    const found = text !== undefined && definesFunction(text) ? callersOf(path, graph) : NONE;
    if (found !== undefined && found.paths.length + found.commands.length > 0) {
      const commandReading = (command: YamlCaller) =>
        new CallerReading({ ...command, site: siteOf(PROJECT_ROOT_FILE) });
      callers.set(
        path,
        functionCallers(() => [
          ...found.paths.map(readingOf),
          ...found.commands.map(commandReading),
        ]),
      );
    }
  }
  return callers;
}
