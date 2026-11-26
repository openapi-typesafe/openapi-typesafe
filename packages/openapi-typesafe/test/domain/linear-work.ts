import { ScannedText } from "../../src/domain/scanned-text.js";

/**
 * The linearity check of the free-text scans: the characters a scan reads from its text
 * (`ScannedText`), for a text of `n` characters and of four times as many. A linear scan reads
 * four times as much from the longer text; a quadratic one sixteen times as much.
 */

/** About the length of the shorter text: long enough for a square to show. */
const LINEAR_TEXT_LENGTH = 10_000;

/** How many times longer the second text is. */
const LONGER_TEXT_FACTOR = 4;

/** The characters a linear scan may read for each character of its text. */
export const WORK_PER_CHARACTER = 30;

/** How much more a scan of the longer text may read: four times, and a tenth more. */
export const LONGER_TEXT_WORK_RATIO = 4.4;

/**
 * The units the texts repeat: each one makes some part of a scan run long (a run with no end,
 * many URL starts in one run, many `@`, `?` or marks), with and without spaces between them.
 */
const LINEAR_SHAPES: readonly string[] = [
  ...["://", "://?", ":// ", "://.", "://. ", "ab:", "http:", "http:.", "ab:/", "1a://"],
  ...["a.b-", "http:!", "!", "'", "http:'", "http://a,", "http:a", "'http:a',", "http://a@"],
  ...["http:a@,", "http://a?", "http://[", "http://a/", "C:\\a@", "LNws:/", ":/", ":/a@"],
  ...["http://h/@", "s3://a:\\", "xhttp:/", "http:?", ".", "a"],
  // URLs whose host the URL parser reads.
  ...["http:///a@", "file:///ahttp:", "https://h/@a/", "xhttp://a@"],
  // Two starts (`xhttp:` and `http:`) that share one authority with an empty user info, so the
  // scan asks for the user info end before the same place twice.
  ...["xhttp://@b/", "xhttp://:@b/", "xhttp://@b ", "1http://@h/", "Xhttps://@h?", "xhttp://@"],
  // Queries already hidden, which the backstop checks against the body end and passes over.
  ...["x://h?***#", "://?***#", "x://h?***?"],
  // Runs apart: one URL, query, mark or user info in each.
  ...["http://u:p@h/x?q ", "a?b ", "x://a ", "http://a@b@c "],
];

/**
 * The characters a scan trims from the end of a run or a URL body. A run of units followed by
 * a run of them makes a scan that trims again for each unit read the trailer once per unit.
 */
const LINEAR_TRAILERS: readonly string[] = ["!", ".", ")", ","];

/** A text of one unit only, with no trailer after it. */
const NO_TRAILER = "";

/**
 * Each unit alone, and each unit paired with each trailer: the unit's run first, then the
 * trailer's run.
 */
export const LINEAR_CASES: readonly (readonly [string, string])[] = [
  ...LINEAR_SHAPES.map((unit) => [unit, NO_TRAILER] as const),
  ...LINEAR_SHAPES.flatMap((unit) => LINEAR_TRAILERS.map((trailer) => [unit, trailer] as const)),
];

function repeatedTo(unit: string, length: number): string {
  return unit.repeat(Math.ceil(length / unit.length));
}

/** What one scan of a text read, and how long the text was. */
interface Work {
  readonly work: number;
  readonly length: number;
}

/**
 * What one scan of `unit` repeated to about `length` characters read. With a trailer, the unit
 * fills the first half and the trailer the second.
 */
function workOf(
  scan: (text: ScannedText) => unknown,
  unit: string,
  length: number,
  trailer: string,
): Work {
  const parts =
    trailer === NO_TRAILER
      ? [repeatedTo(unit, length)]
      : [repeatedTo(unit, length / 2), repeatedTo(trailer, length / 2)];
  const text = new ScannedText(parts.join(""));
  scan(text);
  return { work: text.readCount, length: text.length };
}

/** What one scan reads from the text of a unit and a trailer, and from one four times as long. */
export function workGrowth(
  scan: (text: ScannedText) => unknown,
  unit: string,
  trailer: string = NO_TRAILER,
): { readonly once: Work; readonly longer: Work } {
  return {
    once: workOf(scan, unit, LINEAR_TEXT_LENGTH, trailer),
    longer: workOf(scan, unit, LONGER_TEXT_FACTOR * LINEAR_TEXT_LENGTH, trailer),
  };
}
