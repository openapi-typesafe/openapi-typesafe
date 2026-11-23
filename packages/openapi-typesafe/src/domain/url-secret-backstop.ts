import { type HiddenRange, mergedRanges } from "./hidden-ranges.js";
import { FRAGMENT_START, HIDDEN, QUERY_START, URL_TRAILERS, USER_INFO_END } from "./url-syntax.js";

/**
 * A second, independent pass over text whose URL secrets free-text-urls.ts has hidden. It does
 * not read URLs; it holds two plain rules that any text shown to a user keeps, so a mistake in
 * reading a URL can not show a secret in the shapes below:
 * - User info: in a part without whitespace, `?` or `#`, the text from the slashes after its
 *   first `:/` or `:\` to its last `@` shows as `***` (an empty one or a lone `:` is no secret);
 *   after three or more `/`, to its last `@` before the next `/`.
 * - Query: in a run without whitespace, after a URL mark (`:/`, `:\`, or a scheme the loader
 *   reads, `http:`) and before a `#` that follows it, a `?` must be followed by `***` and then by
 *   a `#` or the end of the run; else the rest of the run after the `?` is hidden.
 * Both rules only replace text with `***`, so the pass can only hide more, and each reads every
 * character a fixed number of times.
 */

/** What ends a part of the text where a user info may be: whitespace, `?` or `#`. */
const USER_INFO_PART_ENDS = /[\s"<>?#]/g;
const AUTHORITY_MARKS = /:[/\\]+/g;
const SLASH = "/";
/** Slashes that leave the authority empty: `file:///path`, `http:///host`. */
const EMPTY_AUTHORITY = /^:\/{3,}$/;
const NO_SECRET_USER_INFO: ReadonlySet<string> = new Set(["", ":", HIDDEN]);
/** What ends a run of URL characters, read backwards one character at a time and forwards. */
const RUN_END = /[\s"<>]/;
const RUN_ENDS = new RegExp(RUN_END.source, "g");
/**
 * The tokens that the query rule reads: a URL mark (`:/`, `:\`, or a scheme the loader reads),
 * a `?` or a `#`. A mark holds no `?` or `#`, so the marks come out as a search for marks alone.
 */
const QUERY_TOKEN = /:[/\\]|(?:https?|file):|[?#]/gi;

/** Where the part of the text around `position` ends: at the next match of the global `ends`. */
function partEnd(text: string, position: number, ends: RegExp): number {
  ends.lastIndex = position;
  return ends.exec(text)?.index ?? text.length;
}

/** Where the part of the text around `position` starts: after the last character of `end`. */
function partStart(text: string, position: number, end: RegExp): number {
  let index = position;
  while (index > 0 && !end.test(text.charAt(index - 1))) {
    index--;
  }
  return index;
}

/** The user info that the first rule finds after the first mark of a part, if any. */
function userInfoRange(
  text: string,
  mark: RegExpExecArray,
  partEndAt: number,
): HiddenRange | undefined {
  const start = mark.index + mark[0].length;
  // The part is read on its own, so no search runs past it and the pass stays linear.
  const part = text.slice(start, partEndAt);
  // After an empty authority (`file:///path`) a path follows, so the user info ends at a slash.
  const slash = EMPTY_AUTHORITY.test(mark[0]) ? part.indexOf(SLASH) : -1;
  const at = part.lastIndexOf(USER_INFO_END, slash === -1 ? part.length : slash - 1);
  if (at === -1 || NO_SECRET_USER_INFO.has(part.slice(0, at))) {
    return undefined;
  }
  return { start, end: start + at };
}

/**
 * Every user info that the first rule finds. Only the parts with a mark are read, and each
 * one once: after its first mark the search goes on from its end.
 */
function userInfoRanges(text: string): HiddenRange[] {
  const ranges: HiddenRange[] = [];
  AUTHORITY_MARKS.lastIndex = 0;
  for (let mark = AUTHORITY_MARKS.exec(text); mark !== null; mark = AUTHORITY_MARKS.exec(text)) {
    const end = partEnd(text, mark.index, USER_INFO_PART_ENDS);
    const range = userInfoRange(text, mark, end);
    if (range !== undefined) {
      ranges.push(range);
    }
    AUTHORITY_MARKS.lastIndex = Math.max(end, AUTHORITY_MARKS.lastIndex);
  }
  return ranges;
}

/** Where the run ends, less the closing punctuation at its end. */
function bodyEndOf(run: string): number {
  let end = run.length;
  while (end > 0 && URL_TRAILERS.has(run.charAt(end - 1))) {
    end--;
  }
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
function firstShownQuery(run: string, bodyEnd: number): number {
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
function queryRanges(text: string): HiddenRange[] {
  const ranges: HiddenRange[] = [];
  for (let question = text.indexOf(QUERY_START); question !== -1; ) {
    const start = partStart(text, question, RUN_END);
    const end = partEnd(text, question, RUN_ENDS);
    const run = text.slice(start, end);
    const bodyEnd = bodyEndOf(run);
    const query = firstShownQuery(run, bodyEnd);
    if (query !== -1) {
      ranges.push({ start: start + query + 1, end: start + bodyEnd });
    }
    question = text.indexOf(QUERY_START, end);
  }
  return ranges;
}

/** The parts of the text that the two rules above find still shown, in order and apart. */
export function missedUrlSecretRanges(text: string): HiddenRange[] {
  return mergedRanges([...userInfoRanges(text), ...queryRanges(text)]);
}
