import { appendAll } from "../list-append.js";
import type { ScriptSink } from "./nested-scripts.js";
import type { ScriptSpan } from "./script-text.js";

/**
 * An expansion that fills a derived script, with what runs that script (none for a text that
 * may not run), and the variable the expansion reads (`$x`, `"${x}"`), if it is one.
 */
export interface FilledHole extends ScriptSpan {
  readonly sink?: ScriptSink | undefined;
  readonly variable?: string | undefined;
}

/** Which holes run, and the variables an eval or `sh -c` expands (below). */
export interface RunningHoles {
  readonly isRun: (hole: FilledHole) => boolean;
  readonly evaluated: ReadonlySet<string>;
}

/**
 * Whether the script of each hole runs: an eval's or `sh -c`'s, or a variable's value where an
 * eval or `sh -c` expands that variable, through other variables too (`y=$x; eval "$y"`).
 */
export function runningHoles(holes: readonly FilledHole[]): RunningHoles {
  const reads = new Map<string, string[]>();
  const pending: string[] = [];
  for (const hole of holes) {
    if (hole.variable === undefined) {
      continue;
    }
    if (hole.sink?.kind === "run") {
      pending.push(hole.variable);
    } else if (hole.sink?.kind === "variable") {
      const names = reads.get(hole.sink.name) ?? [];
      names.push(hole.variable);
      reads.set(hole.sink.name, names);
    }
  }
  const evaluated = new Set<string>();
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (!evaluated.has(name)) {
      evaluated.add(name);
      appendAll(pending, reads.get(name) ?? []);
    }
  }
  const isRun = (hole: FilledHole): boolean =>
    hole.sink?.kind === "run" || (hole.sink?.kind === "variable" && evaluated.has(hole.sink.name));
  return { isRun, evaluated };
}
