import type { CallerReading } from "../domain/shell-policy/function-callers.js";
import type { YamlCaller } from "../domain/yaml-callers.js";

/**
 * The files above the project's sourced files, read once for all of them (round 21). A function
 * of a sourced file may be called by any file up its chain of sourcers, and by the CI commands
 * that name a file of that chain (sourced-function-callers.ts). Each file was asked for that
 * whole chain, which a chain of n files that each source the next made n² work. Here each file is
 * read once: what names it, which files it sources, and, once a body reads a name, which callers
 * run or mention that name. A file's callers for a name are then only those callers, each found
 * up the chain from the file.
 */

/** What one file of the graph shows: the files that source it, its own CI callers. */
export interface CallerNode {
  readonly sourcers: readonly string[];
  readonly commands: readonly YamlCaller[];
  /** Whether every file that names it is a sourcer the plan reads or a CI file it follows. */
  readonly isKnown: boolean;
}

/** A caller of the graph: a sourcer's script, or a CI command of a file. */
interface Caller {
  readonly reading: CallerReading;
  readonly owner: string;
  /** A CI command calls the functions of its own file too; a script those of what it sources. */
  readonly isCommand: boolean;
}

/** How the graph reads its files: their nodes and the readings of their callers. */
export interface CallerGraphReads {
  readonly nodeOf: (path: string) => CallerNode;
  readonly scriptOf: (path: string) => CallerReading;
  readonly commandOf: (command: YamlCaller) => CallerReading;
}

/** Adds a value to the list of a key. */
function pushTo<K, V>(lists: Map<K, V[]>, key: K, value: V): void {
  const list = lists.get(key);
  if (list === undefined) {
    lists.set(key, [value]);
  } else {
    list.push(value);
  }
}

/** The sourcing graph above a set of files, each file read once. */
export class SourcedCallerGraph {
  private readonly reads: CallerGraphReads;
  private readonly nodes = new Map<string, CallerNode>();
  /** The files each file sources, the other way of `sourcers`. */
  private readonly below = new Map<string, string[]>();
  private unknownBelow: ReadonlySet<string> | undefined;
  private callerIndex: { byName: Map<string, Caller[]>; computedBelow: Set<string> } | undefined;

  constructor(starts: Iterable<string>, reads: CallerGraphReads) {
    this.reads = reads;
    const queue = [...starts];
    for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
      if (this.nodes.has(path)) {
        continue;
      }
      const node = reads.nodeOf(path);
      this.nodes.set(path, node);
      for (const sourcer of node.sourcers) {
        pushTo(this.below, sourcer, path);
        queue.push(sourcer);
      }
    }
  }

  /** Whether a file has a caller: a file that sources it, or a CI command that names it. */
  hasCallers(path: string): boolean {
    const node = this.nodes.get(path);
    const sourcers = node?.sourcers.filter((sourcer) => sourcer !== path) ?? [];
    return sourcers.length + (node?.commands.length ?? 0) > 0;
  }

  /** Whether the tool sees every caller of a file: no file up its chain is named otherwise. */
  isKnown(path: string): boolean {
    this.unknownBelow ??= this.reachedBelow(
      [...this.nodes].flatMap(([file, node]) => (node.isKnown ? [] : [file])),
      true,
    );
    return !this.unknownBelow.has(path);
  }

  /**
   * The callers that may call a function of a file by `name`, or undefined where one may call
   * any function (a computed program word up the chain).
   */
  callersOf(path: string, name: string): CallerReading[] | undefined {
    const index = this.indexed();
    if (index.computedBelow.has(path)) {
      return undefined;
    }
    const candidates = index.byName.get(name) ?? [];
    return candidates
      .filter(({ owner, isCommand }) => (isCommand && owner === path) || this.isAbove(owner, path))
      .map(({ reading }) => reading);
  }

  /** The callers of every file, by the names they run or mention, read on the first ask. */
  private indexed() {
    if (this.callerIndex !== undefined) {
      return this.callerIndex;
    }
    const callers = this.allCallers();
    const byName = new Map<string, Caller[]>();
    for (const caller of callers) {
      for (const name of new Set(caller.reading.names())) {
        pushTo(byName, name, caller);
      }
    }
    const computed = callers.filter(({ reading }) => reading.isComputed());
    const ownersOf = (isCommand: boolean) =>
      computed.filter((caller) => caller.isCommand === isCommand).map(({ owner }) => owner);
    const computedBelow = new Set([
      ...this.reachedBelow(ownersOf(true), true),
      ...this.reachedBelow(ownersOf(false), false),
    ]);
    this.callerIndex = { byName, computedBelow };
    return this.callerIndex;
  }

  /** The CI commands of every file, and the script of every file that sources one. */
  private allCallers(): Caller[] {
    const commands = [...this.nodes].flatMap(([owner, node]) =>
      node.commands.map((command) => ({
        reading: this.reads.commandOf(command),
        owner,
        isCommand: true,
      })),
    );
    const scripts = [...this.below.keys()].map((owner) => ({
      reading: this.reads.scriptOf(owner),
      owner,
      isCommand: false,
    }));
    return [...commands, ...scripts];
  }

  /** The files below the given ones, down their sources, with them where `isSelf` says so. */
  private reachedBelow(from: readonly string[], isSelf: boolean): Set<string> {
    const reached = new Set<string>(isSelf ? from : []);
    const queue = isSelf ? [...from] : from.flatMap((file) => this.below.get(file) ?? []);
    for (const file of queue) {
      reached.add(file);
    }
    for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
      for (const next of this.below.get(file) ?? []) {
        if (!reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }
    return reached;
  }

  /** Whether `upper` sources `path`, at any depth: a search up from `path`, nearest first. */
  private isAbove(upper: string, path: string): boolean {
    const seen = new Set<string>();
    const level = [path];
    for (let at = 0; at < level.length; at++) {
      for (const sourcer of this.nodes.get(level[at] as string)?.sourcers ?? []) {
        if (sourcer === upper && upper !== path) {
          return true;
        }
        if (!seen.has(sourcer)) {
          seen.add(sourcer);
          level.push(sourcer);
        }
      }
    }
    return false;
  }
}
