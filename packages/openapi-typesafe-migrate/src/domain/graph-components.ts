/**
 * The strongly connected components of a directed graph (Tarjan's algorithm), found with an
 * explicit stack: a graph of project files (a chain of includes) is as deep as the project, so
 * the walk must not use the call stack. Each node and edge is visited once.
 */

/** The components of a graph, and the component of each node. */
export interface GraphComponents<T> {
  /** The components, each after every component it reaches: sinks first. */
  readonly components: readonly (readonly T[])[];
  readonly componentOf: ReadonlyMap<T, number>;
}

/** A node under way: its index in the walk, the lowest index it reaches, its next edge. */
interface Visit<T> {
  readonly node: T;
  readonly targets: readonly T[];
  next: number;
}

/** The walk's state: the index of each node, its low link, and the stack of open nodes. */
interface Walk<T> {
  readonly index: Map<T, number>;
  readonly low: Map<T, number>;
  readonly open: T[];
  readonly isOpen: Set<T>;
  readonly components: T[][];
  readonly componentOf: Map<T, number>;
}

function enter<T>(walk: Walk<T>, node: T, targetsOf: (node: T) => readonly T[]): Visit<T> {
  walk.index.set(node, walk.index.size);
  walk.low.set(node, walk.index.size - 1);
  walk.open.push(node);
  walk.isOpen.add(node);
  return { node, targets: targetsOf(node), next: 0 };
}

/** Closes a node: when it is the root of a component, pops the component off the stack. */
function leave<T>(walk: Walk<T>, node: T): void {
  if (walk.low.get(node) !== walk.index.get(node)) {
    return;
  }
  const component: T[] = [];
  for (let member = walk.open.pop(); member !== undefined; member = walk.open.pop()) {
    walk.isOpen.delete(member);
    walk.componentOf.set(member, walk.components.length);
    component.push(member);
    if (member === node) {
      break;
    }
  }
  walk.components.push(component);
}

const lower = <T>(walk: Walk<T>, node: T, value: number): void => {
  walk.low.set(node, Math.min(walk.low.get(node) as number, value));
};

/** Walks from one node not yet visited, until every node it reaches is closed. */
function walkFrom<T>(walk: Walk<T>, start: T, targetsOf: (node: T) => readonly T[]): void {
  const visits = [enter(walk, start, targetsOf)];
  for (let visit = visits.at(-1); visit !== undefined; visit = visits.at(-1)) {
    const target = visit.targets[visit.next];
    visit.next += 1;
    if (target === undefined) {
      visits.pop();
      leave(walk, visit.node);
      const parent = visits.at(-1);
      if (parent !== undefined) {
        lower(walk, parent.node, walk.low.get(visit.node) as number);
      }
    } else if (!walk.index.has(target)) {
      visits.push(enter(walk, target, targetsOf));
    } else if (walk.isOpen.has(target)) {
      lower(walk, visit.node, walk.index.get(target) as number);
    }
  }
}

/** The strongly connected components of the graph of `nodes` and the edges `targetsOf` gives. */
export function graphComponents<T>(
  nodes: Iterable<T>,
  targetsOf: (node: T) => readonly T[],
): GraphComponents<T> {
  const walk: Walk<T> = {
    ...{ index: new Map(), low: new Map(), open: [], isOpen: new Set() },
    ...{ components: [], componentOf: new Map() },
  };
  for (const node of nodes) {
    if (!walk.index.has(node)) {
      walkFrom(walk, node, targetsOf);
    }
  }
  return { components: walk.components, componentOf: walk.componentOf };
}
