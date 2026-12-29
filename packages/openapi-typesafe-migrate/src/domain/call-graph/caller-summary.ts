import type { OpenEdge } from "../closed-set.js";
import { passedFlags, splitFields } from "../shell-policy/caller-arguments.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { ArgPiece } from "./caller-slots.js";
import type { GraphCall } from "./graph-calls.js";
import { ANY_HIDDEN_FLAGS, type HiddenFlags } from "./hidden-flags.js";

/**
 * What reaches a slot of a body, folded into a summary of a constant size (docs/architecture/
 * migrate-call-graph.md, "The one pass"): the old flags seen, the first site that passes one,
 * and whether all that pass one are sure, exact and editable.
 */

/** A call whose own words reach the slot: its place, its words, the old flags they hold. */
export interface ReachedSite {
  /** The file the call is written in. */
  readonly path: string;
  /** Where the call starts in its text. */
  readonly at: number;
  readonly location: string;
  /** The filling words that the tool may rename, where the call is editable. */
  readonly words: readonly ShellWord[];
  /** The old flags of its words as written, and of their fields where the shell splits them. */
  readonly flags: readonly string[];
  readonly splitFlags: readonly string[];
  /** Why its words may hold more than the tool sees (`$X`, an unread part), read the same ways. */
  readonly edge: OpenEdge | undefined;
  readonly splitEdge: OpenEdge | undefined;
  readonly isEditable: boolean;
}

/** An edge the tool cannot see past, at the call that leads to it. */
export interface LocatedEdge {
  readonly location: string;
  readonly edge: OpenEdge;
}

/**
 * The old flags that reach a slot, by one reading of the words that hold them: the first site
 * that passes one, and whether every such site may have its flags renamed where they are written.
 * A site that passes no old flag says nothing here: it neither keeps a name nor blocks a rename.
 */
export interface FlagReach {
  readonly refusal: ReachedSite | undefined;
  readonly isRenamable: boolean;
}

/** The summary of what reaches a slot (above). */
export interface ReachSummary {
  readonly flags: ReadonlySet<string>;
  /** The flags of the words as written, and of the fields the shell splits them into. */
  readonly whole: FlagReach;
  readonly split: FlagReach;
  readonly isSplit: boolean;
}

/** What one question gets: the summary, and the sites and edges no earlier one listed. */
export interface CallerReach {
  readonly summary: ReachSummary;
  readonly sites: readonly ReachedSite[];
  readonly opens: readonly LocatedEdge[];
  /** Why the asked body itself may be run by callers the project does not show. */
  readonly entry: OpenEdge | undefined;
}

const NO_FLAGS: FlagReach = { refusal: undefined, isRenamable: true };

export const EMPTY_SUMMARY: ReachSummary = {
  flags: new Set(),
  whole: NO_FLAGS,
  split: NO_FLAGS,
  isSplit: false,
};

const union = (left: ReadonlySet<string>, right: Iterable<string>): ReadonlySet<string> => {
  const added = [...right].filter((item) => !left.has(item));
  return added.length === 0 ? left : new Set([...left, ...added]);
};

const joinReaches = (left: FlagReach, right: FlagReach): FlagReach => ({
  refusal: left.refusal ?? right.refusal,
  isRenamable: left.isRenamable && right.isRenamable,
});

/** The summary of both: the union of their flags, the first of their sites. */
export const joinSummaries = (left: ReachSummary, right: ReachSummary): ReachSummary => ({
  flags: union(left.flags, right.flags),
  whole: joinReaches(left.whole, right.whole),
  split: joinReaches(left.split, right.split),
  isSplit: left.isSplit || right.isSplit,
});

const keptReach = (reach: FlagReach): FlagReach =>
  reach.refusal === undefined ? reach : { ...reach, isRenamable: false };

/** The summary where a way to the slot is not proven: no old flag that takes it is renamed. */
export const unprovenSummary = (summary: ReachSummary): ReachSummary => ({
  ...summary,
  whole: keptReach(summary.whole),
  split: keptReach(summary.split),
});

/** The old flags of a site, by how the words that reach the slot are read. */
export const siteFlags = (site: ReachedSite, isSplit: boolean): readonly string[] =>
  isSplit ? site.splitFlags : site.flags;

/** Why a site may pass more than its flags, by how the words that reach the slot are read. */
export const siteEdge = (site: ReachedSite, isSplit: boolean): OpenEdge | undefined =>
  isSplit ? site.splitEdge : site.edge;

/** The summary of one site, whose words stand at a proven place or not. */
export function siteSummary(site: ReachedSite, isProven: boolean): ReachSummary {
  const isEditable = isProven && site.isEditable;
  const reachOf = (isSplit: boolean): FlagReach =>
    siteFlags(site, isSplit).length === 0
      ? NO_FLAGS
      : { refusal: site, isRenamable: isEditable && siteEdge(site, isSplit) === undefined };
  return {
    flags: new Set(site.flags),
    whole: reachOf(false),
    split: reachOf(true),
    isSplit: false,
  };
}

type WrittenPiece = Extract<ArgPiece, { kind: "written" }>;

/**
 * Why a call may pass an old flag that no word shows, by one reading of its words. Where the slot
 * stands at no flag place of the generator (flag-places.ts), only a flag that a value of the text
 * writes counts. The call's own open part (`xargs`, a line not read) comes first, as one step
 * with its flags.
 */
function edgeOf(
  call: GraphCall,
  pieces: readonly WrittenPiece[],
  reading: { readonly by: keyof HiddenFlags; readonly isFlagPlace: boolean },
): OpenEdge | undefined {
  const { by, isFlagPlace } = reading;
  const hides = ({ hidden = ANY_HIDDEN_FLAGS }: WrittenPiece) =>
    hidden[by] === "flag" || (isFlagPlace && hidden[by] === "any");
  const words = passedFlags(pieces.filter(hides).map(({ value }) => value));
  const hidden = words.kind === "open" ? words.edge : undefined;
  if (!isFlagPlace) {
    return hidden;
  }
  return call.edge ?? hidden ?? (call.passed?.kind === "open" ? call.passed.edge : undefined);
}

/** The site of a call whose written words fill a slot, or of the flags it gives otherwise. */
export function callSite(
  call: GraphCall,
  pieces: readonly WrittenPiece[],
  isFlagPlace: boolean,
): ReachedSite {
  const values = pieces.map(({ value }) => value);
  const given = call.passed?.items ?? [];
  return {
    path: call.path,
    at: call.at,
    location: call.location,
    words: pieces.flatMap(({ word }) => (word === undefined ? [] : [word])),
    flags: [...new Set([...passedFlags(values).items, ...given])],
    splitFlags: [...new Set([...passedFlags(splitFields(values)).items, ...given])],
    edge: edgeOf(call, pieces, { by: "whole", isFlagPlace }),
    splitEdge: edgeOf(call, pieces, { by: "split", isFlagPlace }),
    // Flags that no word of the call shows (its own `set`) have no place to be renamed at.
    isEditable: call.isEditable && given.length === 0,
  };
}
