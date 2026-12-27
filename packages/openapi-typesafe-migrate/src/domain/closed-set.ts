/**
 * A set the tool reads in full, or one with an edge it cannot see past (ADR-048, "Fail
 * closed"): the callers of a body, and the words they pass. A closed set holds all its items;
 * an open one holds the items seen and names why more may come. Stage (e) adds the edges of
 * value readers.
 */

/** Why a set may hold more than the tool sees. */
export type OpenEdge =
  /** A body that gets its caller's words (`"$@"`, an exec ENTRYPOINT), with no caller seen. */
  | "no-visible-caller"
  /** A caller site whose words the tool did not read (a Bazel `srcs`, xargs's input). */
  | "unread-site"
  /** A caller that passes words the shell computes (`gen "$X"`, a run of `$IMAGE`). */
  | "open-words"
  /** A call that the tool cannot tie to one body (a function defined more than once). */
  | "dynamic-call";

/** A closed set of items, or an open one with the items seen. */
export type ClosedSet<T> =
  | { readonly kind: "closed"; readonly items: readonly T[] }
  | { readonly kind: "open"; readonly edge: OpenEdge; readonly items: readonly T[] };

/** A closed set of these items. */
export const closedSet = <T>(items: readonly T[]): ClosedSet<T> => ({ kind: "closed", items });

/** An open set of the items seen, with the edge it cannot see past. */
export const openSet = <T>(edge: OpenEdge, items: readonly T[] = []): ClosedSet<T> => ({
  kind: "open",
  edge,
  items,
});

/** The set with these items in place of its own, open on the same edge. */
export const withItems = <T>(set: ClosedSet<T>, items: readonly T[]): ClosedSet<T> =>
  set.kind === "closed" ? closedSet(items) : openSet(set.edge, items);

/** The set made open on `edge`, unless it is open already (its first edge is kept). */
export const opened = <T>(set: ClosedSet<T>, edge: OpenEdge): ClosedSet<T> =>
  set.kind === "open" ? set : openSet(edge, set.items);
