import { appendAll } from "./list-append.js";
import type { ScriptCallIndex, ScriptCallSite } from "./package-script-sites.js";
import type { ProjectCommand } from "./project-commands.js";

/**
 * The commands that the words of a package.json script call reach (ADR-048, eighteenth and
 * nineteenth reviews): the package manager appends them to the last command of the script it
 * runs, or, where that one runs another script (`"b": "npm run a --"`), to the end of that
 * call. The ends of every call are found once by a post-order walk on an explicit stack and
 * memoized, so a chain of scripts is read once for all the words that enter it. A walk that
 * marked a call as seen once for any words lost the words of a second entry.
 */

/** A command that the words of a script call reach, with the words it then has. */
export interface PassedOnCall {
  readonly values: string[];
  /** The words the caller passes, which the command reads after its own. */
  readonly passed: readonly string[];
  /** The command the words reach: the last command of a script. */
  readonly end: ProjectCommand;
  /** The call that passes the words. */
  readonly site: ScriptCallSite;
}

/** The last commands of the scripts a call runs, and the calls among them that run a script. */
interface ScriptGraph {
  readonly lastOf: ReadonlyMap<string, ProjectCommand[]>;
  readonly bySite: ReadonlyMap<ProjectCommand, ScriptCallSite[]>;
}

/** The last commands that the words of a call reach in the end. */
type Ends = ReadonlySet<ProjectCommand>;

/** Items by a key of each. */
function groupedBy<K, T>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const known = groups.get(key);
    if (known === undefined) {
      groups.set(key, [item]);
    } else {
      known.push(item);
    }
  }
  return groups;
}

const lastCommandsOf = (graph: ScriptGraph, site: ScriptCallSite): ProjectCommand[] =>
  graph.lastOf.get(`${site.manifest}:${site.name}`) ?? [];

/** The ends of one call, from those of the calls its script's last commands make. */
function ownEnds(
  site: ScriptCallSite,
  graph: ScriptGraph,
  memo: ReadonlyMap<ScriptCallSite, Ends>,
) {
  const ends = new Set<ProjectCommand>();
  for (const last of lastCommandsOf(graph, site)) {
    const inner = graph.bySite.get(last) ?? [];
    // A call that may pass on some of the appended words counts (`npm run a F=x` passes `F=x`).
    const passing = inner.filter(({ appendedBy }) => appendedBy !== undefined);
    const innerEnds = passing.flatMap((one) => [...(memo.get(one) ?? [])]);
    for (const end of inner.length === 0 ? [last] : innerEnds) {
      ends.add(end);
    }
  }
  return ends;
}

/**
 * The state of one walk over all calls: the ends found, and the calls entered. One set serves
 * the whole walk, so each call is entered once (ADR-048, twentieth review: a set rebuilt from the
 * memo per call made a workspace of many packages quadratic).
 */
interface Walk {
  readonly memo: Map<ScriptCallSite, Ends>;
  readonly entered: Set<ScriptCallSite>;
}

/** The ends of a call (above), read after those of its inner calls. */
function endsOf(start: ScriptCallSite, graph: ScriptGraph, walk: Walk): Ends {
  const { memo, entered } = walk;
  const stack: { site: ScriptCallSite; isExit: boolean }[] = [{ site: start, isExit: false }];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const { site, isExit } = next;
    if (isExit) {
      memo.set(site, ownEnds(site, graph, memo));
    } else if (!entered.has(site)) {
      entered.add(site);
      stack.push({ site, isExit: true });
      const inner = lastCommandsOf(graph, site).flatMap((last) => graph.bySite.get(last) ?? []);
      const fresh = inner.filter((one) => !entered.has(one));
      appendAll(
        stack,
        fresh.map((one) => ({ site: one, isExit: false })),
      );
    }
  }
  return memo.get(start) ?? new Set<ProjectCommand>();
}

/** The commands that the words of the project's script calls reach (above). */
export function passedOnCalls(
  commands: readonly ProjectCommand[],
  calls: ScriptCallIndex,
): PassedOnCall[] {
  const graph: ScriptGraph = {
    lastOf: groupedBy(
      commands.filter(
        ({ isLast, script, takesAppended }) =>
          isLast && script !== undefined && takesAppended !== false,
      ),
      (command) => `${command.path}:${command.script}`,
    ),
    bySite: groupedBy(calls.sites, (site) => site.command),
  };
  const walk: Walk = { memo: new Map(), entered: new Set() };
  const passing = calls.sites.filter(({ passed }) => passed.length > 0);
  return passing.flatMap((site) =>
    [...endsOf(site, graph, walk)].map((end) => ({
      values: [...end.values, ...site.passed],
      passed: site.passed,
      end,
      site,
    })),
  );
}
