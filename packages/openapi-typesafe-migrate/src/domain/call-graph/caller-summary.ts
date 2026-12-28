import type { OpenEdge } from "../closed-set.js";
import { passedFlags, splitFields } from "../shell-policy/caller-arguments.js";
import type { ShellWord } from "../shell-word-parts.js";
import type { GraphCall } from "./caller-graph.js";

/**
 * What reaches a slot of a body, folded into a summary of a constant size (docs/architecture/
 * migrate-call-graph.md, "The one pass"): the old flags seen, the first site that passes one,
 * the first edge the tool cannot see past, and whether the words are sure, exact, editable.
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
  /** Why its words may hold more than the tool sees (`$X`, an unread part). */
  readonly edge: OpenEdge | undefined;
  readonly isEditable: boolean;
}

/** An edge the tool cannot see past, at the call that leads to it. */
export interface LocatedEdge {
  readonly location: string;
  readonly edge: OpenEdge;
}

/** The summary of what reaches a slot (above). */
export interface ReachSummary {
  readonly flags: ReadonlySet<string>;
  readonly splitFlags: ReadonlySet<string>;
  /** The first site, in the order read, whose words hold an old flag. */
  readonly refusal: ReachedSite | undefined;
  readonly open: LocatedEdge | undefined;
  readonly hasSites: boolean;
  /** The file of the sites where they are all in one file; undefined otherwise. */
  readonly sitePath: string | undefined;
  readonly isOnePath: boolean;
  readonly isCyclic: boolean;
  readonly isSplit: boolean;
  readonly isSure: boolean;
  readonly isEditable: boolean;
  /** Whether no widened or uncertain position is reached: only then may a flag be renamed. */
  readonly isExact: boolean;
}

/** What one question gets: the summary, and the sites and edges no earlier one listed. */
export interface CallerReach {
  readonly summary: ReachSummary;
  readonly sites: readonly ReachedSite[];
  readonly opens: readonly LocatedEdge[];
  /** Why the asked body itself may be run by callers the project does not show. */
  readonly entry: OpenEdge | undefined;
}

export const EMPTY_SUMMARY: ReachSummary = {
  flags: new Set(),
  splitFlags: new Set(),
  refusal: undefined,
  open: undefined,
  hasSites: false,
  sitePath: undefined,
  isOnePath: true,
  isCyclic: false,
  isSplit: false,
  isSure: true,
  isEditable: true,
  isExact: true,
};

const union = (left: ReadonlySet<string>, right: Iterable<string>): ReadonlySet<string> => {
  const added = [...right].filter((item) => !left.has(item));
  return added.length === 0 ? left : new Set([...left, ...added]);
};

/** The summary of both: the union of their flags, the first of their sites and edges. */
export function joinSummaries(left: ReachSummary, right: ReachSummary): ReachSummary {
  return {
    flags: union(left.flags, right.flags),
    splitFlags: union(left.splitFlags, right.splitFlags),
    refusal: left.refusal ?? right.refusal,
    open: left.open ?? right.open,
    hasSites: left.hasSites || right.hasSites,
    sitePath: left.sitePath ?? right.sitePath,
    isOnePath:
      left.isOnePath &&
      right.isOnePath &&
      (left.sitePath === undefined ||
        right.sitePath === undefined ||
        left.sitePath === right.sitePath),
    isCyclic: left.isCyclic || right.isCyclic,
    isSplit: left.isSplit || right.isSplit,
    isSure: left.isSure && right.isSure,
    isEditable: left.isEditable && right.isEditable,
    isExact: left.isExact && right.isExact,
  };
}

/** The summary of one site. */
export function siteSummary(site: ReachedSite, isExact: boolean): ReachSummary {
  const hasFlag = site.flags.length > 0 || site.splitFlags.length > 0;
  const open = site.edge === undefined ? undefined : { location: site.location, edge: site.edge };
  return {
    ...EMPTY_SUMMARY,
    flags: new Set(site.flags),
    splitFlags: new Set(site.splitFlags),
    refusal: hasFlag ? site : undefined,
    open,
    hasSites: true,
    sitePath: site.path,
    isEditable: site.isEditable,
    isExact,
  };
}

/**
 * The site of a call whose written words fill a slot, or of the flags it gives otherwise. Where
 * the slot stands at no flag place of the generator (flag-places.ts), only the old flags the
 * tool sees count: the words it does not see give no edge.
 */
export function callSite(
  call: GraphCall,
  values: readonly string[],
  filled: { readonly words: readonly ShellWord[]; readonly isFlagPlace: boolean },
): ReachedSite {
  const { words, isFlagPlace } = filled;
  const whole = passedFlags(values);
  const split = passedFlags(splitFields(values));
  const given = call.passed?.items ?? [];
  // The call's own open part (`xargs`, a line not read) comes first, as one step with its flags.
  const open =
    call.edge ??
    (whole.kind === "open" ? whole.edge : undefined) ??
    (call.passed?.kind === "open" ? call.passed.edge : undefined);
  const edge = isFlagPlace ? open : undefined;
  return {
    path: call.path,
    at: call.at,
    location: call.location,
    words,
    flags: [...new Set([...whole.items, ...given])],
    splitFlags: [...new Set([...split.items, ...given])],
    edge,
    isEditable: call.isEditable,
  };
}
