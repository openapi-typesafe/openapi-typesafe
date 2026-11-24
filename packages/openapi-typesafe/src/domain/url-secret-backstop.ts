import { type HiddenRange, mergedRanges } from "./hidden-ranges.js";
import { ForwardSearch, literalPattern, UNMETERED, type WorkMeter } from "./text-search.js";
import {
  AUTHORITY_END,
  AUTHORITY_START,
  FILE_SCHEME,
  FRAGMENT_START,
  HIDDEN,
  isDriveColon,
  QUERY_START,
  SPECIAL_AUTHORITY_END,
  SPECIAL_SCHEMES,
  URL_TRAILERS,
  USER_INFO_END,
} from "./url-syntax.js";

/**
 * A second, independent pass over text whose URL secrets free-text-urls.ts has hidden. It does
 * not read URLs; it holds two plain rules that any text shown to a user keeps, so a mistake in
 * reading a URL can not show a secret in the shapes below:
 * - User info: in a part without whitespace, `?` or `#`, after a `:/` or `:\` that is no drive
 *   (`C:\x`), the user info shows as `***` (an empty one or a lone `:` is no secret). Where the
 *   scheme before it and the authority after it parse, it is what the URL standard reads as user
 *   info; else it is all the text to the last `@` of the part.
 * - Query: in a run without whitespace, after a URL mark (`:/`, `:\`, or a scheme the loader
 *   reads, `http:`) and before a `#` that follows it, a `?` must be followed by `***` and then by
 *   a `#` or the end of the run; else the rest of the run after the `?` is hidden.
 * Both rules only replace text with `***`, so the pass can only hide more, and each reads every
 * character a fixed number of times. Each read counts on a `WorkMeter`, which tests use to check
 * that it does.
 */

/** What ends a part of the text where a user info may be: whitespace, `?` or `#`. */
const USER_INFO_PART_ENDS = /[\s"<>?#]/g;
const AUTHORITY_MARKS = /:[/\\]+/g;
const COLON_LENGTH = 1;
const SCHEME_CHARACTER = /[a-z\d+.-]/i;
/** A scheme starts with a letter: the scheme of `1http:` is `http:`. */
const SCHEME = /[a-z][a-z\d+.-]*$/i;
const NO_SECRET_USER_INFO: ReadonlySet<string> = new Set(["", ":", HIDDEN]);
/** What ends a run of URL characters, read backwards one character at a time and forwards. */
const RUN_END = /[\s"<>]/;
const RUN_ENDS = new RegExp(RUN_END.source, "g");
/** Where the authority after a mark may run: to the next mark, and to the end of its part. */
interface MarkBounds {
  readonly next: number;
  readonly partEnd: number;
}

/** Whether a URL's authority parses, and the user info the URL standard reads in it if so. */
interface Reading {
  readonly parses: boolean;
  readonly range?: HiddenRange | undefined;
}

const NOT_PARSED: Reading = { parses: false };
/** `file:` with fewer than two slashes has no host, so no user info (`file:/a@b`). */
const NO_HOST: Reading = { parses: true };

/**
 * The tokens that the query rule reads: a URL mark (`:/`, `:\`, or a scheme the loader reads),
 * a `?` or a `#`. A mark holds no `?` or `#`, so the marks come out as a search for marks alone.
 */
const QUERY_TOKEN = /:[/\\]|(?:https?|file):|[?#]/gi;

/** Where the part of the text around `position` ends: at the next match of the global `ends`. */
function partEnd(text: string, position: number, ends: RegExp, meter: WorkMeter): number {
  ends.lastIndex = position;
  const end = ends.exec(text)?.index ?? text.length;
  meter.count(end - position + 1);
  return end;
}

/** Where the part of the text around `position` starts: after the last character of `end`. */
function partStart(text: string, position: number, end: RegExp, meter: WorkMeter): number {
  let index = position;
  while (index > 0 && !end.test(text.charAt(index - 1))) {
    index--;
  }
  meter.count(position - index + 1);
  return index;
}

/** The scheme the letters before the `:` at `colon` spell, as `http:`, or "" if none. */
function schemeBefore(text: string, colon: number, meter: WorkMeter): string {
  let start = colon;
  while (start > 0 && SCHEME_CHARACTER.test(text.charAt(start - 1))) {
    start--;
  }
  meter.count(colon - start + 1);
  const scheme = SCHEME.exec(text.slice(start, colon))?.[0];
  return scheme === undefined ? "" : `${scheme.toLowerCase()}:`;
}

/** The next authority mark from `AUTHORITY_MARKS.lastIndex` on that is not a drive, if any. */
function nextMark(text: string, meter: WorkMeter): RegExpExecArray | null {
  const from = AUTHORITY_MARKS.lastIndex;
  let mark = AUTHORITY_MARKS.exec(text);
  while (mark !== null && isDriveColon(text, mark.index)) {
    mark = AUTHORITY_MARKS.exec(text);
  }
  meter.count((mark === null ? text.length : AUTHORITY_MARKS.lastIndex) - from + 1);
  return mark;
}

/** The user info that runs from `start` to the last `@` before `end`, if it holds a secret. */
function userInfoBefore(
  text: string,
  start: number,
  end: number,
  meter: WorkMeter,
): HiddenRange | undefined {
  // The part is read on its own, so no search runs past it and the pass stays linear.
  const part = text.slice(start, end);
  meter.count(part.length + 1);
  const at = part.lastIndexOf(USER_INFO_END);
  if (at === -1 || NO_SECRET_USER_INFO.has(part.slice(0, at))) {
    return undefined;
  }
  return { start, end: start + at };
}

/**
 * The URL at `mark` read as the URL standard reads it: whether its scheme and authority parse,
 * and its user info if so. It starts after the slashes (two for `file:`, `//` for a scheme that
 * is not special) and ends at the first `/` (also `\` for a special scheme);
 * one that the next mark cuts at `bounds.next` counts as one that does not parse.
 */
function parsedUserInfo(
  text: string,
  mark: RegExpExecArray,
  bounds: MarkBounds,
  meter: WorkMeter,
): Reading {
  const scheme = schemeBefore(text, mark.index, meter);
  const isSpecial = SPECIAL_SCHEMES.has(scheme);
  const slashes = mark[0].slice(COLON_LENGTH);
  // A mark with no scheme before it never parses: `URL.canParse` needs one.
  if (!(isSpecial || slashes.startsWith(AUTHORITY_START))) {
    return NOT_PARSED;
  }
  if (scheme === FILE_SCHEME && slashes.length < AUTHORITY_START.length) {
    return NO_HOST;
  }
  const readSlashes = isSpecial && scheme !== FILE_SCHEME ? slashes.length : AUTHORITY_START.length;
  const start = mark.index + COLON_LENGTH + readSlashes;
  const rest = text.slice(start, bounds.next);
  meter.count(rest.length + 1);
  const length = rest.search(isSpecial ? SPECIAL_AUTHORITY_END : AUTHORITY_END);
  if (length === -1 && bounds.next < bounds.partEnd) {
    return NOT_PARSED;
  }
  const authority = length === -1 ? rest : rest.slice(0, length);
  if (!URL.canParse(`${scheme}${AUTHORITY_START}${authority}`)) {
    return NOT_PARSED;
  }
  return { parses: true, range: userInfoBefore(text, start, start + authority.length, meter) };
}

/**
 * Every user info that the first rule finds. Only the parts with a mark are read; an authority
 * that parses is read up to the next mark, and one that does not ends the reading of its part.
 */
function userInfoRanges(text: string, meter: WorkMeter): HiddenRange[] {
  const ranges: HiddenRange[] = [];
  const userInfoEnds = new ForwardSearch(text, literalPattern(USER_INFO_END), meter);
  AUTHORITY_MARKS.lastIndex = 0;
  let partEndAt = -1;
  for (let mark = nextMark(text, meter); mark !== null; ) {
    if (mark.index >= partEndAt) {
      partEndAt = partEnd(text, mark.index, USER_INFO_PART_ENDS, meter);
    }
    let next = nextMark(text, meter);
    const markEnd = mark.index + mark[0].length;
    const bounds = { next: Math.min(next?.index ?? text.length, partEndAt), partEnd: partEndAt };
    // With no `@` left in the part there is no user info, and `URL.canParse` is slow.
    const reading =
      userInfoEnds.at(markEnd) < partEndAt ? parsedUserInfo(text, mark, bounds, meter) : NOT_PARSED;
    const range = reading.parses ? reading.range : userInfoBefore(text, markEnd, partEndAt, meter);
    if (range !== undefined) {
      ranges.push(range);
    }
    if (!reading.parses && next !== null && next.index < partEndAt) {
      AUTHORITY_MARKS.lastIndex = partEndAt;
      next = nextMark(text, meter);
    }
    mark = next;
  }
  return ranges;
}

/** Where the run ends, less the closing punctuation at its end. */
function bodyEndOf(run: string, meter: WorkMeter): number {
  let end = run.length;
  while (end > 0 && URL_TRAILERS.has(run.charAt(end - 1))) {
    end--;
  }
  meter.count(run.length - end + 1);
  return end;
}

/** Whether the `?` at `query` is followed by `***` and then by a `#` or the end of the body. */
function isHiddenQuery(run: string, query: number, bodyEnd: number): boolean {
  const after = query + 1 + HIDDEN.length;
  return (
    run.startsWith(HIDDEN, query + 1) &&
    (after === bodyEnd || run.startsWith(FRAGMENT_START, after))
  );
}

/** The first `?` of the body that the query rule says hides the rest, or -1. */
function firstShownQuery(run: string, bodyEnd: number, meter: WorkMeter): number {
  // The tokens are read at most to the end of the run.
  meter.count(run.length + 1);
  let isQueryPossible = false;
  QUERY_TOKEN.lastIndex = 0;
  for (let token = QUERY_TOKEN.exec(run); token !== null; token = QUERY_TOKEN.exec(run)) {
    if (token.index >= bodyEnd) {
      return -1;
    }
    if (token[0] === FRAGMENT_START) {
      isQueryPossible = false;
    } else if (token[0] !== QUERY_START) {
      isQueryPossible = true;
    } else if (isQueryPossible && !isHiddenQuery(run, token.index, bodyEnd)) {
      return token.index;
    }
  }
  return -1;
}

/**
 * Every query that the second rule finds: the rest of a run after its first shown `?`. Only the
 * runs with a `?` are read, since most runs are plain words, and each one once.
 */
function queryRanges(text: string, meter: WorkMeter): HiddenRange[] {
  const ranges: HiddenRange[] = [];
  const questions = new ForwardSearch(text, literalPattern(QUERY_START), meter);
  for (let question = questions.at(0); question < text.length; ) {
    const start = partStart(text, question, RUN_END, meter);
    const end = partEnd(text, question, RUN_ENDS, meter);
    const run = text.slice(start, end);
    const bodyEnd = bodyEndOf(run, meter);
    const query = firstShownQuery(run, bodyEnd, meter);
    if (query !== -1) {
      ranges.push({ start: start + query + 1, end: start + bodyEnd });
    }
    question = questions.at(end);
  }
  return ranges;
}

/**
 * The parts of the text that the two rules above find still shown, in order and apart. `meter`
 * counts the characters the pass reads.
 */
export function missedUrlSecretRanges(text: string, meter: WorkMeter = UNMETERED): HiddenRange[] {
  return mergedRanges([...userInfoRanges(text, meter), ...queryRanges(text, meter)]);
}
