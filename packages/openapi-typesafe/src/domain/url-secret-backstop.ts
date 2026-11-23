import { type HiddenRange, mergedRanges } from "./hidden-ranges.js";
import { FRAGMENT_START, HIDDEN, QUERY_START, USER_INFO_END } from "./url-syntax.js";

/**
 * A second, independent pass over text whose URL secrets free-text-urls.ts has hidden. It does
 * not read URLs; it holds two plain rules that any text shown to a user keeps, so a mistake in
 * reading a URL can not show a secret in the shapes below:
 * - User info: after a `:` and one or more `/` or `\`, a run without `/`, `\`, `?`, `#` or
 *   whitespace that ends in `@` shows as `***` (an empty one or a lone `:` is no secret).
 * - Query: in a run without whitespace, after a URL mark (`:/`, `:\`, or a scheme the loader
 *   reads, `http:`) and before a `#` that follows it, a `?` that is not followed by `***` hides
 *   the rest of the run.
 * Both rules only replace text with `***`, so the pass can only hide more, and each reads every
 * character a fixed number of times.
 */

const USER_INFO = /:[/\\]+([^/\\?#\s"<>]*)@/g;
const NO_SECRET_USER_INFO: ReadonlySet<string> = new Set(["", ":", HIDDEN]);
const RUN = /[^\s"<>]+/g;
const URL_MARK = /:[/\\]|(?:https?|file):/gi;
/** Closing punctuation at the end of a run belongs to the message, as free-text-urls.ts reads. */
const RUN_TRAILERS: ReadonlySet<string> = new Set([
  ...[".", ",", ":", ";", "!", "?", "'"],
  ...[")", "]", "}"],
]);

/** Every user info that the first rule finds. */
function userInfoRanges(text: string): HiddenRange[] {
  const ranges: HiddenRange[] = [];
  for (const match of text.matchAll(USER_INFO)) {
    const userInfo = match[1] ?? "";
    if (!NO_SECRET_USER_INFO.has(userInfo)) {
      const end = match.index + match[0].length - USER_INFO_END.length;
      ranges.push({ start: end - userInfo.length, end });
    }
  }
  return ranges;
}

/** Where the run ends, less the closing punctuation at its end. */
function bodyEndOf(run: string): number {
  let end = run.length;
  while (end > 0 && RUN_TRAILERS.has(run.charAt(end - 1))) {
    end--;
  }
  return end;
}

/** The first `?` of the body that the query rule says hides the rest, or -1. */
function firstShownQuery(run: string, bodyEnd: number): number {
  const markEnds = Array.from(run.matchAll(URL_MARK), (mark) => mark.index + mark[0].length);
  let nextMark = 0;
  let isQueryPossible = false;
  // The body never ends in `?` (it is closing punctuation), so a `?` in it has text after it.
  for (let position = 0; position < bodyEnd; position++) {
    if (markEnds[nextMark] === position) {
      isQueryPossible = true;
      nextMark++;
    }
    const character = run.charAt(position);
    if (character === FRAGMENT_START) {
      isQueryPossible = false;
    } else if (character === QUERY_START && isQueryPossible) {
      if (!run.startsWith(HIDDEN, position + 1)) {
        return position;
      }
    }
  }
  return -1;
}

/** Every query that the second rule finds: the rest of a run after its first shown `?`. */
function queryRanges(text: string): HiddenRange[] {
  const ranges: HiddenRange[] = [];
  for (const run of text.matchAll(RUN)) {
    const bodyEnd = bodyEndOf(run[0]);
    const query = firstShownQuery(run[0], bodyEnd);
    if (query !== -1) {
      ranges.push({ start: run.index + query + 1, end: run.index + bodyEnd });
    }
  }
  return ranges;
}

/** The parts of the text that the two rules above find still shown, in order and apart. */
export function missedUrlSecretRanges(text: string): HiddenRange[] {
  return mergedRanges([...userInfoRanges(text), ...queryRanges(text)]);
}
