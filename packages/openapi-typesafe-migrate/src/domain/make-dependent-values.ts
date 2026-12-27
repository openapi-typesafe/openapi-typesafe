/**
 * The target-specific assignments that the targets needing a target give it (ADR-048,
 * eighteenth review): make builds a prerequisite with the values of the target it builds it for,
 * so each dependent, however deep, with an assignment of its own for a name is one more list of
 * assignments in the prerequisite's recipes. Walking the dependents of every target is square
 * in a chain of targets, and cubic where references in prerequisite lists may name any target.
 * So the lists are pushed down the graph once per name: the targets are read in strongly
 * connected components (Tarjan's algorithm on an explicit stack), each component after the
 * components of its dependents, and keeps the distinct lists of its dependents, up to
 * `MANY_LISTS`; past that it is "many", which the values read as computed (unknown). A rule
 * whose prerequisite list has a reference may need any target: its targets give every target
 * their lists, as one set shared by all.
 */

/** The distinct lists that the dependents of a target give it, or that they are too many. */
export interface DependentLists<E> {
  readonly lists: ReadonlyMap<string, readonly E[]>;
  readonly isMany: boolean;
}

/** How the graph of one name is read. */
export interface DependentGraph<E> {
  /** The targets that list `target` as a prerequisite, by a literal or a pattern. */
  readonly needing: (target: string) => readonly string[];
  /** The targets of the rules whose prerequisite lists have a reference. */
  readonly anyNeeding: readonly string[];
  /** The assignments of the name a dependent gives (empty for none), and their key. */
  readonly listOf: (dependent: string) => readonly E[];
  readonly keyOf: (list: readonly E[]) => string;
}

/** The distinct lists kept before a target's dependents count as many. */
export const MANY_LISTS = 8;

/** A summary being filled. */
interface Filling<E> {
  lists: Map<string, readonly E[]>;
  isMany: boolean;
}

const emptyFilling = <E>(): Filling<E> => ({ lists: new Map(), isMany: false });

/** Adds one list to a summary, or marks it many. */
function addList<E>(into: Filling<E>, list: readonly E[], keyOf: (list: readonly E[]) => string) {
  if (list.length === 0 || into.isMany) {
    return;
  }
  const key = keyOf(list);
  if (!into.lists.has(key) && into.lists.size >= MANY_LISTS) {
    into.isMany = true;
    return;
  }
  into.lists.set(key, list);
}

/** Adds the lists of another summary. */
function addAll<E>(into: Filling<E>, from: DependentLists<E>): void {
  into.isMany ||= from.isMany;
  for (const [key, list] of from.lists) {
    if (into.isMany) {
      return;
    }
    if (!into.lists.has(key) && into.lists.size >= MANY_LISTS) {
      into.isMany = true;
      return;
    }
    into.lists.set(key, list);
  }
}

/** The state of one Tarjan walk. */
interface Walk {
  readonly index: Map<string, number>;
  readonly low: Map<string, number>;
  readonly onStack: Set<string>;
  readonly component: string[];
}

/** The lists of the dependents of each target of one name (above). */
export class DependentValues<E> {
  readonly #graph: DependentGraph<E>;
  readonly #summaries = new Map<string, DependentLists<E>>();
  #shared: DependentLists<E> | undefined;

  constructor(graph: DependentGraph<E>) {
    this.#graph = graph;
  }

  /** The lists the dependents of `target` give it. */
  of(target: string): DependentLists<E> {
    const own = this.#own(target);
    const shared = this.#sharedLists();
    if (shared.lists.size === 0 && !shared.isMany) {
      return own;
    }
    const all = emptyFilling<E>();
    addAll(all, own);
    addAll(all, shared);
    return all;
  }

  /** The lists through literal and pattern prerequisites only. */
  #own(target: string): DependentLists<E> {
    if (!this.#summaries.has(target)) {
      this.#walkFrom(target);
    }
    return this.#summaries.get(target) as DependentLists<E>;
  }

  /** The lists that the rules with a reference prerequisite give every target. */
  #sharedLists(): DependentLists<E> {
    if (this.#shared === undefined) {
      const shared = emptyFilling<E>();
      for (const dependent of this.#graph.anyNeeding) {
        addList(shared, this.#graph.listOf(dependent), this.#graph.keyOf);
        addAll(shared, this.#own(dependent));
      }
      this.#shared = shared;
    }
    return this.#shared;
  }

  /** Tarjan's algorithm from `start`, on an explicit stack of targets and edge cursors. */
  #walkFrom(start: string): void {
    const walk: Walk = { index: new Map(), low: new Map(), onStack: new Set(), component: [] };
    const frames: { target: string; next: readonly string[]; at: number }[] = [];
    const enter = (target: string) => {
      walk.index.set(target, walk.index.size);
      walk.low.set(target, walk.index.get(target) as number);
      walk.onStack.add(target);
      walk.component.push(target);
      frames.push({ target, next: this.#graph.needing(target), at: 0 });
    };
    enter(start);
    for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
      const next = frame.next[frame.at];
      frame.at += 1;
      if (next === undefined) {
        frames.pop();
        this.#leave(frame.target, walk, frames.at(-1)?.target);
      } else if (!walk.index.has(next) && !this.#summaries.has(next)) {
        enter(next);
      } else if (walk.onStack.has(next)) {
        const low = Math.min(walk.low.get(frame.target) as number, walk.index.get(next) as number);
        walk.low.set(frame.target, low);
      }
    }
  }

  /** Leaves a target: closes its component when it is the root, and lowers its parent. */
  #leave(target: string, walk: Walk, parent: string | undefined): void {
    const low = walk.low.get(target) as number;
    if (parent !== undefined) {
      walk.low.set(parent, Math.min(walk.low.get(parent) as number, low));
    }
    if (low !== walk.index.get(target)) {
      return;
    }
    const members: string[] = [];
    for (let member = walk.component.pop(); member !== undefined; member = walk.component.pop()) {
      walk.onStack.delete(member);
      members.push(member);
      if (member === target) {
        break;
      }
    }
    this.#close(members);
  }

  /** The lists of one component: every dependent's own, and the lists of those outside it. */
  #close(members: readonly string[]): void {
    const inside = new Set(members);
    const filling = emptyFilling<E>();
    for (const member of members) {
      for (const dependent of this.#graph.needing(member)) {
        addList(filling, this.#graph.listOf(dependent), this.#graph.keyOf);
        const outer = inside.has(dependent) ? undefined : this.#summaries.get(dependent);
        if (outer !== undefined) {
          addAll(filling, outer);
        }
      }
    }
    for (const member of members) {
      this.#summaries.set(member, filling);
    }
  }
}
