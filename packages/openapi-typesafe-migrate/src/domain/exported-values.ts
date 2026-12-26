import type { Finding } from "./argument-findings.js";
import { keptInSpans } from "./linked-renames.js";
import { GENERATOR_COMMAND } from "./package-names.js";

/**
 * The values a file puts into the environment of programs it does not hold (ADR-048, round 27):
 * a justfile's `export N := …` or any value under `set export`, a Dockerfile's `ENV` and `ARG`,
 * and a YAML `env:` or `environment:` map or list (GitHub Actions, Taskfile, Compose). Shell and
 * make exports are read with the programs of their own text (value-readers.ts,
 * make-value-readers.ts); a dotenv line is data the tool does not rename. Each format only says
 * which values it exports; exported-value-readers.ts decides, for all of them, which readers
 * hold a value that names the generator.
 */

/** A span of a text: its start and its end offsets. */
export interface ValueSpan {
  readonly start: number;
  readonly end: number;
}

/** A value a file exports: its name and the span of the line that sets it. */
export interface ExportedValue {
  readonly name: string;
  readonly span: ValueSpan;
}

/** An exported value that a reader in another file holds: kept, with a step at both ends. */
export interface HeldValue {
  readonly span: ValueSpan;
  /** The `file:line` of the first reader. */
  readonly readBy: string;
}

/**
 * The findings of a file with each held value kept (exported-value-readers.ts): the renames in
 * its span become steps that name the reader, and the flag renames there are dropped.
 */
export const withHeldValues = (
  findings: readonly Finding[],
  text: string,
  held: readonly HeldValue[] = [],
): Finding[] =>
  held.reduce<Finding[]>(
    (decided, { span, readBy }) => keptInSpans(decided, { text, spans: [span] }, { readBy }),
    [...findings],
  );

/** The formats that export values, by how their text sets them. */
export type ExportingFormat = "justfile" | "dockerfile" | "yaml";

/** A line of a text with its start offset. */
interface PlacedLine {
  readonly text: string;
  readonly start: number;
}

const NEWLINE = "\n";
const CONTINUATION = "\\";

/** The lines of a text with their starts. */
function placedLines(text: string): PlacedLine[] {
  let start = 0;
  return text.split(NEWLINE).map((line) => {
    const placed = { text: line, start };
    start += line.length + 1;
    return placed;
  });
}

/** A justfile assignment at the start of a line, with `export` or not. */
const JUST_ASSIGNMENT_RE = /^(export[ \t]+)?([A-Za-z_][\w-]*)[ \t]*:=/;
/** `set export` or `set export := true`: every value reaches the recipes' environment. */
const JUST_SET_EXPORT_RE = /^set[ \t]+export(?:[ \t]*:=[ \t]*true)?[ \t]*$/m;

/** The values of a justfile that reach its recipes' environment. */
function justExports(lines: readonly PlacedLine[], text: string): ExportedValue[] {
  const isAll = JUST_SET_EXPORT_RE.test(text);
  return lines.flatMap(({ text: line, start }) => {
    const match = JUST_ASSIGNMENT_RE.exec(line);
    const name = match?.[2];
    const isExported = isAll || match?.[1] !== undefined;
    return name !== undefined && isExported ? [{ name, span: lineSpan(start, line) }] : [];
  });
}

/** A Dockerfile instruction that sets the environment of later instructions. */
const DOCKER_SETTER_RE = /^[ \t]*(?:ENV|ARG)[ \t](.*)$/i;
/** A `NAME=` pair of an `ENV` or `ARG` line, or the name of the old `ENV NAME value` form. */
const DOCKER_NAME_RE = /(?:^|[ \t])([A-Za-z_]\w*)(?==|[ \t])/g;

/** The values a Dockerfile's `ENV` and `ARG` set, each with its continued lines. */
function dockerExports(lines: readonly PlacedLine[]): ExportedValue[] {
  const values: ExportedValue[] = [];
  for (const [index, { text: line, start }] of lines.entries()) {
    const body = DOCKER_SETTER_RE.exec(line)?.[1];
    if (body === undefined) {
      continue;
    }
    const span = lineSpan(start, line, continuedEnd(lines, index));
    for (const match of body.matchAll(DOCKER_NAME_RE)) {
      values.push({ name: match[1] as string, span });
    }
  }
  return values;
}

/** The end of the last line a trailing backslash continues the line at `index` on. */
function continuedEnd(lines: readonly PlacedLine[], index: number): number {
  let last = index;
  while (lines[last]?.text.trimEnd().endsWith(CONTINUATION) === true && last + 1 < lines.length) {
    last += 1;
  }
  const line = lines[last] as PlacedLine;
  return line.start + line.text.length;
}

/** A YAML key that opens an environment map: `env:` or `environment:`. */
const YAML_ENV_KEY_RE = /^([ \t]*)(?:-[ \t]+)?(?:env|environment):[ \t]*(?:#.*)?$/;
/** An entry of such a map (`NAME: value`) or of such a list (`- NAME=value`, `- "NAME=v"`). */
const YAML_ENV_ENTRY_RE = /^[ \t]*(?:-[ \t]+["']?)?([A-Za-z_][\w.-]*)[ \t]*[:=]/;

/** The values of the `env:` and `environment:` blocks of a YAML text. */
function yamlExports(lines: readonly PlacedLine[]): ExportedValue[] {
  const values: ExportedValue[] = [];
  let blockIndent: number | undefined;
  for (const { text: line, start } of lines) {
    const indent = line.length - line.trimStart().length;
    if (blockIndent !== undefined && line.trim() !== "" && indent <= blockIndent) {
      blockIndent = undefined;
    }
    const opening = YAML_ENV_KEY_RE.exec(line);
    if (opening !== null) {
      blockIndent = (opening[1] ?? "").length;
      continue;
    }
    const name = blockIndent === undefined ? undefined : YAML_ENV_ENTRY_RE.exec(line)?.[1];
    if (name !== undefined) {
      values.push({ name, span: lineSpan(start, line) });
    }
  }
  return values;
}

/** The span of a line, or of it and the lines it continues on, up to `end`. */
const lineSpan = (start: number, line: string, end = start + line.length): ValueSpan => ({
  start,
  end,
});

/**
 * The values a text of a format exports whose own text names the generator: only they can make
 * a reader that the tool does not change see a renamed value.
 */
export function generatorExports(format: ExportingFormat, text: string): ExportedValue[] {
  if (!text.includes(GENERATOR_COMMAND)) {
    return [];
  }
  const lines = placedLines(text);
  const found = {
    justfile: () => justExports(lines, text),
    dockerfile: () => dockerExports(lines),
    yaml: () => yamlExports(lines),
  }[format]();
  return found.filter(({ span }) => text.slice(span.start, span.end).includes(GENERATOR_COMMAND));
}
