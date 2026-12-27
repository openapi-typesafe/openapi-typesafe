import { logicalLines } from "../line-continuations.js";
import type { EmbeddedScript } from "../source/embedded-script.js";
import { composeMaps, DerivedTextBuilder } from "../source/source-map.js";
import type { Span } from "../source/span.js";

/**
 * Make runs each line of a recipe after expansion as a line of its own, and reads `@`, `-` and
 * `+` with the blanks among them at its start as the prefix (GNU make 4.4, job.c
 * `start_job_command`): a value of many lines pasted into a recipe (`define GEN` with
 * `@npx openapi-typescript …` on its second line) gives each of its lines that prefix too. The
 * recipe's own lines lose theirs before the paste (recipe-scripts.ts); this takes off those that
 * a paste puts at the start of a line, so the shell reads what make gives it.
 */

const PREFIX_CHARACTERS: ReadonlySet<string> = new Set(["@", "-", "+", " ", "\t"]);
const LINE_MODE = "line";

/** The prefix at the start of each line of a text: the spans that make takes off. */
function prefixSpans(text: string): Span[] {
  return logicalLines(text).flatMap(({ start, end }): Span[] => {
    let at = start;
    while (at < end && PREFIX_CHARACTERS.has(text[at] as string)) {
      at += 1;
    }
    const hasPrefix = text.slice(start, at).trim() !== "";
    return hasPrefix ? [{ start, end: at }] : [];
  });
}

/** An offset of the text without the spans that end before or hold it. */
function shifted(offset: number, dropped: readonly Span[]): number {
  let shift = 0;
  for (const { start, end } of dropped) {
    if (start >= offset) {
      break;
    }
    shift += Math.min(end, offset) - start;
  }
  return offset - shift;
}

/** The recipe script with the prefixes of its pasted lines taken off (above). */
export function withoutPastedPrefixes(script: EmbeddedScript): EmbeddedScript {
  const dropped = script.mode === LINE_MODE ? prefixSpans(script.text) : [];
  const variants = script.variants?.map(withoutPastedPrefixes);
  if (dropped.length === 0) {
    return variants === undefined ? script : { ...script, variants };
  }
  const builder = new DerivedTextBuilder(script.text, 0);
  let copied = 0;
  for (const { start, end } of dropped) {
    builder.copy(copied, start);
    copied = end;
  }
  builder.copy(copied, script.text.length);
  const { text, map } = builder.build();
  const move = (span: Span): Span => ({
    start: shifted(span.start, dropped),
    end: shifted(span.end, dropped),
  });
  return {
    ...script,
    text,
    map: composeMaps(script.map, map),
    holes: script.holes.map((hole) => ({ ...hole, span: move(hole.span) })),
    ...(script.seams === undefined
      ? {}
      : { seams: script.seams.map((at) => shifted(at, dropped)) }),
    ...(script.flows === undefined
      ? {}
      : { flows: script.flows.map((flow) => ({ ...flow, at: shifted(flow.at, dropped) })) }),
    ...(variants === undefined ? {} : { variants }),
  };
}
