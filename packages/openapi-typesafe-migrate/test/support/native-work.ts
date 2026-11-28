/**
 * The work a run does inside built-ins, which the block counter of work-counts.ts does not see:
 * one block covers an `indexOf` that scans a whole text, so a loop that searches to the end of
 * the text at every line looks linear to it. This count adds, during the run, the code units each
 * string search scans (`indexOf`, `lastIndexOf`, `includes`, `split`, `replace` by a string), the
 * code units each copy returns (`slice`, `substring`, `substr`, `repeat`, `join`), the elements an
 * array search or copy reads, and the code units each regular expression match scans from where
 * it starts to the end of its match (all of `String.prototype` that takes a regular expression
 * goes through `exec`).
 */

type Method = (this: unknown, ...args: unknown[]) => unknown;
type Prototype = Record<string, Method>;
/** How many units a call did: from the receiver, the arguments and the result. */
type Measure = (self: never, args: unknown[], result: never) => number;

const length = (value: unknown): number =>
  typeof value === "string" || Array.isArray(value) ? value.length : 0;
const fromIndex = (value: unknown, fallback: number): number =>
  typeof value === "number" && !Number.isNaN(value) ? Math.max(0, Math.trunc(value)) : fallback;

/** The units a forward search scanned: to the end of what it found, or to the end. */
const forwardSearch: Measure = (self: string, [search, from], found: number) =>
  Math.max(0, (found === -1 ? self.length : found + length(search)) - fromIndex(from, 0));
const backwardSearch: Measure = (self: string, [, from], found: number) =>
  Math.max(0, fromIndex(from, self.length) - (found === -1 ? 0 : found));
const scansWhole: Measure = (self: string) => self.length;
const resultLength: Measure = (_self, _args, result: unknown) => length(result);
const splitPieces: Measure = (self: string) => self.length;
/** `includes` answers a boolean; the units are those its `indexOf` would scan. */
const includesSearch: Measure = (self: string, args) =>
  forwardSearch(self as never, args, String.prototype.indexOf.apply(self, args as never) as never);

const STRING_MEASURES: Readonly<Record<string, Measure>> = {
  indexOf: forwardSearch,
  lastIndexOf: backwardSearch,
  includes: includesSearch,
  split: splitPieces,
  slice: resultLength,
  substring: resultLength,
  substr: resultLength,
  repeat: resultLength,
  replace: (self: string, [pattern]) => (typeof pattern === "string" ? self.length : 0),
  replaceAll: (self: string, [pattern]) => (typeof pattern === "string" ? self.length : 0),
};
const ARRAY_MEASURES: Readonly<Record<string, Measure>> = {
  indexOf: forwardSearch,
  lastIndexOf: backwardSearch,
  includes: scansWhole,
  slice: resultLength,
  join: resultLength,
};

/**
 * The units of one match of `exec`: from where it starts to the end of the match, or to the end
 * of the input when it finds none. A sticky expression tries one place only, so a sticky miss
 * counts one unit: `split` by an expression tries it at each place of the string.
 */
function execUnits(regex: RegExp, input: string, lastIndex: number, match: RegExpExecArray | null) {
  const start = regex.global || regex.sticky ? lastIndex : 0;
  if (match === null) {
    return regex.sticky ? 1 : Math.max(0, input.length - start);
  }
  return Math.max(1, match.index + match[0].length - start);
}

/** Replaces the methods of a prototype with counting ones, and gives back how to restore them. */
function patch(
  prototype: Prototype,
  measures: Readonly<Record<string, Measure>>,
  add: (units: number) => void,
) {
  const originals = Object.keys(measures).map((name) => [name, prototype[name] as Method] as const);
  for (const [name, original] of originals) {
    const measure = measures[name] as Measure;
    prototype[name] = function counted(this: unknown, ...args: unknown[]): unknown {
      const result = original.apply(this, args);
      add(measure(this as never, args, result as never));
      return result;
    };
  }
  return () => {
    for (const [name, original] of originals) {
      prototype[name] = original;
    }
  };
}

/**
 * Runs `work` with the built-ins above counted, and returns its units. The methods are restored
 * after the run, also when it fails.
 */
export async function nativeWorkUnits(work: () => unknown): Promise<number> {
  let units = 0;
  const add = (count: number) => {
    units += count;
  };
  const restoreString = patch(String.prototype as unknown as Prototype, STRING_MEASURES, add);
  const restoreArray = patch(Array.prototype as unknown as Prototype, ARRAY_MEASURES, add);
  const exec = RegExp.prototype.exec;
  RegExp.prototype.exec = function counted(this: RegExp, input: string): RegExpExecArray | null {
    const lastIndex = this.lastIndex;
    const match = exec.call(this, input);
    add(execUnits(this, String(input), lastIndex, match));
    return match;
  };
  try {
    await work();
  } finally {
    RegExp.prototype.exec = exec;
    restoreArray();
    restoreString();
  }
  return units;
}
