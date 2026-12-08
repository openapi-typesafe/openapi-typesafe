import type { FunctionCallers } from "../domain/shell-policy/function-caller-events.js";
import { CallerReading, functionCallers } from "../domain/shell-policy/function-callers.js";
import type { SourceSite } from "../domain/shell-policy/shell-effects.js";
import { definesFunction } from "../domain/shell-policy/sourced-functions.js";

/**
 * The callers of the functions of the project's sourced files (ADR-048): a function of a
 * sourced file runs where a script that sources the file calls it, so its body reads what
 * reaches those calls, when the tool sees every caller. It does where each project file that
 * names the sourced file (by its last path segment) is a script that sources it and that the
 * plan reads, and the same holds for those scripts, up their chain of sources: then no other
 * file can bring the function into a shell. A file the plan does not read that names one (a CI
 * step's `. ./lib.sh`, a package.json script) leaves the callers unknown, as before.
 */

/** The last segment of a path: what any reference to the file must write. */
const lastSegment = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** What the plan read: the texts, which file sources which, and the files that name a file. */
export interface SourcingGraph {
  readonly texts: ReadonlyMap<string, string>;
  /** The files that source a file, by the paths a source of theirs may name. */
  readonly sourcersOf: (path: string) => ReadonlySet<string>;
  /** The project files whose text holds a segment, read once all are read. */
  readonly namingFiles: (segment: string) => readonly string[];
}

/** The scripts that are all the callers of a file's functions, or undefined. */
function callerPaths(path: string, graph: SourcingGraph): string[] | undefined {
  const callers = new Set<string>();
  const queue = [path];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const sourcers = graph.sourcersOf(next);
    const naming = graph.namingFiles(lastSegment(next)).filter((file) => file !== next);
    if (naming.some((file) => !sourcers.has(file) || !graph.texts.has(file))) {
      return undefined;
    }
    for (const sourcer of sourcers) {
      if (!callers.has(sourcer) && sourcer !== path) {
        callers.add(sourcer);
        queue.push(sourcer);
      }
    }
  }
  return [...callers];
}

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
    const paths = text !== undefined && definesFunction(text) ? callerPaths(path, graph) : [];
    if (paths !== undefined && paths.length > 0) {
      callers.set(
        path,
        functionCallers(() => paths.map(readingOf)),
      );
    }
  }
  return callers;
}
