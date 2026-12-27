import { readMakeLines } from "./make-lines.js";

/**
 * An include cycle that make follows (ADR-048 item 6): a file that includes itself, directly, or
 * through other files or a glob. Make reads the cycle again and again until it crashes or runs
 * out of files, in an order the tool cannot prove, so each variable that a file of the cycle
 * assigns (`=`, `:=`, `+=`, `?=`, `override`) is uncertain from the include on: a use of it is a
 * step, never a rename (make-values.ts).
 */
export interface IncludeCycle {
  /** Where the include line that closes the cycle starts in the joined text. */
  readonly start: number;
  /** The variables that the files of the cycle assign. */
  readonly names: ReadonlySet<string>;
}

/**
 * The cycle that including `path` again closes: the files from its open read to the innermost.
 * `open` holds the files being read, outermost first; `textOf` gives a file's text.
 */
export function includeCycle(
  open: ReadonlySet<string>,
  path: string,
  textOf: (path: string) => string | undefined,
  start: number,
): IncludeCycle {
  const files = [...open];
  const cycle = files.slice(files.indexOf(path));
  const names = cycle.flatMap((file) =>
    readMakeLines(textOf(file) ?? "").assignments.map(({ name }) => name),
  );
  return { start, names: new Set(names) };
}
