import { logicalLines } from "../line-continuations.js";
import type { EmbeddedScript, StubFlow } from "../source/embedded-script.js";
import { composeMaps, identityMap, type SourceMap } from "../source/source-map.js";
import type { Span } from "../source/span.js";

/**
 * The parts of an embedded script that one shell each reads: the whole text, or each logical
 * line of it (a recipe line of make or just).
 */

/** A part of an embedded script that one shell reads: its text, holes and map to the Source. */
export interface ShellRun {
  readonly source: string;
  readonly text: string;
  readonly holes: readonly Span[];
  readonly map: SourceMap;
  readonly seams: readonly number[];
  /** What text read elsewhere does to the data of this run (embedded-script.ts `StubFlow`). */
  readonly flows: readonly StubFlow[];
}

/** The runs of a script: the whole text, or each logical line in `line` mode. */
export function shellRuns(source: string, script: EmbeddedScript): ShellRun[] {
  const holes = script.holes.map((hole) => hole.span);
  if (script.mode === "whole") {
    const { text, map, seams = [], flows = [] } = script;
    return [{ source, text, holes, map, seams, flows }];
  }
  const lines = logicalLines(script.text);
  const holesOf = inLines(lines, holes, (hole) => hole);
  const seamsOf = inLines(lines, script.seams ?? [], (seam) => ({ start: seam, end: seam }));
  const flowsOf = inLines(lines, script.flows ?? [], ({ at }) => ({ start: at, end: at }));
  return lines.map((line, index) => ({
    source,
    text: script.text.slice(line.start, line.end),
    holes: (holesOf[index] ?? []).map((hole) => ({
      start: hole.start - line.start,
      end: hole.end - line.start,
    })),
    map: composeMaps(script.map, identityMap(line)),
    seams: (seamsOf[index] ?? [])
      .filter((seam) => seam > line.start && seam < line.end)
      .map((seam) => seam - line.start),
    flows: (flowsOf[index] ?? []).map((flow) => ({ ...flow, at: flow.at - line.start })),
  }));
}

/**
 * The items of a text that each of its `lines` holds whole, by line: both are in order, so one
 * walk over them does it and the work stays linear in the lines and the items.
 */
function inLines<T>(lines: readonly Span[], items: readonly T[], spanOf: (item: T) => Span): T[][] {
  const found: T[][] = lines.map(() => []);
  let line = 0;
  for (const item of items) {
    const span = spanOf(item);
    while (line < lines.length && (lines[line] as Span).end < span.start) {
      line += 1;
    }
    const current = lines[line];
    if (current !== undefined && span.start >= current.start && span.end <= current.end) {
      found[line]?.push(item);
    }
  }
  return found;
}
