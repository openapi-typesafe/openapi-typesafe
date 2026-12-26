import { definitionSpans, type FlaggedCall, flaggedCalls } from "./make-call-sites.js";
import { exportedNames, type PlacedLine, placedLines } from "./make-text-lines.js";
import type { Span } from "./source/span.js";
import { lastAtMost } from "./source/span-cover.js";

/**
 * What the groups of a joined Makefile read from its whole text (make-call-groups.ts,
 * make-value-readers.ts), read once for all its reads. Each read of an included file asks the
 * same text: a scan of it per read made a Makefile of many included files square (round 29).
 */
export interface MakeTextIndex {
  readonly lines: readonly PlacedLine[];
  /** The index of the line an offset is on. */
  readonly lineAt: (offset: number) => number;
  /** The names the text exports, or all for `.EXPORT_ALL_VARIABLES:`. */
  readonly exported: () => ReadonlySet<string> | "all";
  /** The `$(call …)` of the text that pass old flags. */
  readonly flaggedCalls: () => readonly FlaggedCall[];
  /** The spans of the lines that set a variable (make-call-groups.ts `definitionSpans`). */
  readonly definitionsOf: (name: string) => readonly Span[];
}

/** The index of a text (below), built when it is first asked for and then kept. */
export function lazyTextIndex(text: string): () => MakeTextIndex {
  let index: MakeTextIndex | undefined;
  return () => {
    index ??= makeTextIndex(text);
    return index;
  };
}

/** The index of a joined Makefile's text (above); each part is read when first asked. */
export function makeTextIndex(text: string): MakeTextIndex {
  const lines = placedLines(text);
  const starts = lines.map(({ start }) => start);
  let exported: ReadonlySet<string> | "all" | undefined;
  let calls: readonly FlaggedCall[] | undefined;
  const definitions = new Map<string, readonly Span[]>();
  const definitionsOf = (name: string): readonly Span[] => {
    const known = definitions.get(name) ?? definitionSpans(text, name);
    definitions.set(name, known);
    return known;
  };
  return {
    lines,
    lineAt: (offset) => lastAtMost(starts, offset),
    exported: () => {
      exported ??= exportedNames(lines);
      return exported;
    },
    flaggedCalls: () => {
      calls ??= flaggedCalls(text, definitionsOf);
      return calls;
    },
    definitionsOf,
  };
}
