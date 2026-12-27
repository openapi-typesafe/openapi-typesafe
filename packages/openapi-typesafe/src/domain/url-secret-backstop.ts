import { type HiddenRange, mergedRanges } from "./hidden-ranges.js";
import type { CharacterClass, ScannedText, TextMatch, TextPart } from "./scanned-text.js";
import { ForwardSearch } from "./text-search.js";
import {
  AUTHORITY_ENDS,
  AUTHORITY_MARKS,
  FILE_SCHEME_START,
  QUERY_MARKS,
  QUERY_OR_FRAGMENTS,
  RUN_ENDS,
  SCHEME_CHARACTER,
  SCHEME_START,
  SLASH_RUN_ENDS,
  SPECIAL_AUTHORITY_ENDS,
  SPECIAL_SCHEME,
  URL_TRAILER,
  USER_INFO_ENDS,
  USER_INFO_PART_ENDS,
} from "./url-patterns.js";
import { isDriveColon } from "./url-starts.js";
import {
  AUTHORITY_START,
  FRAGMENT_START,
  HIDDEN,
  isParsedAuthority,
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
 * character a fixed number of times.
 */

const COLON_LENGTH = 1;
/** User info that holds no secret: empty, a lone `:`, or what the scan already hid. */
const EMPTY_PASSWORD = ":";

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

/** Where the part of the text around `position` ends: at the next character of `ends`. */
function partEnd(text: ScannedText, position: number, ends: CharacterClass): number {
  const at = text.indexOfAny(ends, position);
  return at === -1 ? text.length : at;
}

/**
 * The scheme, with its colon, that the letters before the `:` at `colon` spell (`http:`), or
 * undefined if none. It is read once a mark: the runs before two marks never overlap, since a
 * colon ends a run.
 */
function schemeBefore(text: ScannedText, colon: number): TextPart | undefined {
  let start = colon;
  while (start > 0 && text.isAnyAt(SCHEME_CHARACTER, start - 1)) {
    start--;
  }
  while (start < colon && !text.isAnyAt(SCHEME_START, start)) {
    start++;
  }
  return start === colon ? undefined : { start, end: colon + COLON_LENGTH };
}

/** The next authority mark, a colon and its run of slashes, at or after `from` that is no drive. */
function nextMark(text: ScannedText, from: number): TextMatch | null {
  let mark = text.find(AUTHORITY_MARKS, from);
  while (mark !== null && isDriveColon(text, mark.index)) {
    mark = text.find(AUTHORITY_MARKS, mark.end);
  }
  if (mark === null) {
    return null;
  }
  return { index: mark.index, end: partEnd(text, mark.index + COLON_LENGTH, SLASH_RUN_ENDS) };
}

/** Whether the user info from `start` to `end` holds no secret: "", ":" or `***`. */
function isNoSecret(text: ScannedText, start: number, end: number): boolean {
  const length = end - start;
  return (
    length === 0 ||
    (length === EMPTY_PASSWORD.length && text.startsWith(EMPTY_PASSWORD, start)) ||
    (length === HIDDEN.length && text.startsWith(HIDDEN, start))
  );
}

/** The user info that runs from `start` to the last `@` before `end`, if it holds a secret. */
function userInfoBefore(text: ScannedText, start: number, end: number): HiddenRange | undefined {
  const at = text.lastIndexIn(USER_INFO_END, start, end);
  if (at === -1 || isNoSecret(text, start, at)) {
    return undefined;
  }
  return { start, end: at };
}

/** The first rule: the user info after each authority mark. */
class UserInfoPass {
  readonly #text: ScannedText;
  readonly #authorityEnds: ForwardSearch;
  readonly #specialAuthorityEnds: ForwardSearch;
  readonly #userInfoEnds: ForwardSearch;

  constructor(text: ScannedText) {
    this.#text = text;
    this.#authorityEnds = new ForwardSearch(text, AUTHORITY_ENDS);
    this.#specialAuthorityEnds = new ForwardSearch(text, SPECIAL_AUTHORITY_ENDS);
    this.#userInfoEnds = new ForwardSearch(text, USER_INFO_ENDS);
  }

  /**
   * Every user info that the rule finds. Only the parts with a mark are read; an authority that
   * parses is read up to the next mark, and one that does not ends the reading of its part.
   */
  ranges(): HiddenRange[] {
    const ranges: HiddenRange[] = [];
    let partEndAt = -1;
    for (let mark = nextMark(this.#text, 0); mark !== null; ) {
      if (mark.index >= partEndAt) {
        partEndAt = partEnd(this.#text, mark.index, USER_INFO_PART_ENDS);
      }
      const markEnd = mark.end;
      let next = nextMark(this.#text, markEnd);
      const bounds = {
        next: Math.min(next?.index ?? this.#text.length, partEndAt),
        partEnd: partEndAt,
      };
      const reading = this.#readingOf(mark, bounds);
      const range = reading.parses ? reading.range : userInfoBefore(this.#text, markEnd, partEndAt);
      if (range !== undefined) {
        ranges.push(range);
      }
      if (!reading.parses && next !== null && next.index < partEndAt) {
        next = nextMark(this.#text, partEndAt);
      }
      mark = next;
    }
    return ranges;
  }

  /** How the URL at `mark` reads; with no `@` left in the part it has no user info. */
  #readingOf(mark: TextMatch, bounds: MarkBounds): Reading {
    // `URL.canParse` is slow, so a part with no `@` after the mark skips it.
    return this.#userInfoEnds.at(mark.end) < bounds.partEnd
      ? this.#parsedUserInfo(mark, bounds)
      : NOT_PARSED;
  }

  /**
   * The URL at `mark` read as the URL standard reads it: whether its scheme and authority parse,
   * and its user info if so. It starts after the slashes (two for `file:`, `//` for a scheme that
   * is not special) and ends at the first `/` (also `\` for a special scheme);
   * one that the next mark cuts at `bounds.next` counts as one that does not parse.
   */
  #parsedUserInfo(mark: TextMatch, bounds: MarkBounds): Reading {
    const scheme = schemeBefore(this.#text, mark.index);
    // A mark with no scheme before it never parses: `URL.canParse` needs one.
    if (scheme === undefined) {
      return NOT_PARSED;
    }
    const isSpecial = this.#text.isAt(SPECIAL_SCHEME, scheme.start);
    const isFile = isSpecial && this.#text.isAt(FILE_SCHEME_START, scheme.start);
    const slashesStart = mark.index + COLON_LENGTH;
    const slashes = mark.end - slashesStart;
    if (!(isSpecial || this.#text.startsWith(AUTHORITY_START, slashesStart))) {
      return NOT_PARSED;
    }
    if (isFile && slashes < AUTHORITY_START.length) {
      return NO_HOST;
    }
    const readSlashes = isSpecial && !isFile ? slashes : AUTHORITY_START.length;
    const start = slashesStart + readSlashes;
    const ends = isSpecial ? this.#specialAuthorityEnds : this.#authorityEnds;
    const found = ends.at(start);
    if (found >= bounds.next && bounds.next < bounds.partEnd) {
      return NOT_PARSED;
    }
    const authority = { start, end: Math.min(found, bounds.next) };
    if (!this.#text.holds(isParsedAuthority, scheme, authority)) {
      return NOT_PARSED;
    }
    return { parses: true, range: userInfoBefore(this.#text, start, authority.end) };
  }
}

/** Whether the `?` at `query` is followed by `***` and then by a `#` or the end of the body. */
function isHiddenQuery(text: ScannedText, query: number, bodyEnd: number): boolean {
  const after = query + 1 + HIDDEN.length;
  return (
    text.startsWith(HIDDEN, query + 1) &&
    (after === bodyEnd || text.startsWith(FRAGMENT_START, after))
  );
}

/**
 * The second rule: the rest of a run after its first shown `?`. A run is read from its first
 * mark, since a `?` before it shows no query: most runs, plain words, are skipped by one search
 * for marks. After a mark only a `?` or a `#` changes what the rule finds, and after a `#` only
 * the next mark. Each part of the text is read at most twice, and each body end once.
 */
class QueryPass {
  readonly #text: ScannedText;
  readonly #runEnds: ForwardSearch;
  readonly #queryOrFragments: ForwardSearch;
  #runEnd = -1;
  #bodyEnd = -1;

  constructor(text: ScannedText) {
    this.#text = text;
    this.#runEnds = new ForwardSearch(text, RUN_ENDS);
    this.#queryOrFragments = new ForwardSearch(text, QUERY_OR_FRAGMENTS);
  }

  /** Every query that the rule finds. */
  ranges(): HiddenRange[] {
    const ranges: HiddenRange[] = [];
    for (let mark = this.#text.find(QUERY_MARKS, 0); mark !== null; ) {
      this.#runEnd = this.#runEnds.at(mark.index);
      this.#bodyEnd = -1;
      const range = this.#shownQueryAfter(mark.end);
      if (range !== undefined) {
        ranges.push(range);
      }
      mark = this.#text.find(QUERY_MARKS, this.#runEnd);
    }
    return ranges;
  }

  /** The query of the first shown `?` of the run at or after `from`, which follows a mark. */
  #shownQueryAfter(from: number): HiddenRange | undefined {
    for (let at = from; ; ) {
      const next = this.#queryOrFragments.at(at);
      if (next >= this.#runEnd) {
        return undefined;
      }
      if (this.#text.startsWith(FRAGMENT_START, next)) {
        // After a fragment a `?` shows no query until the next mark.
        const mark = this.#text.find(QUERY_MARKS, next + 1);
        if (mark === null || mark.index >= this.#runEnd) {
          return undefined;
        }
        at = mark.end;
        continue;
      }
      const bodyEnd = this.#bodyEndAfter(next);
      if (next < bodyEnd && !isHiddenQuery(this.#text, next, bodyEnd)) {
        return { start: next + 1, end: bodyEnd };
      }
      at = next + 1;
    }
  }

  /**
   * Where the body of the run ends, less the closing punctuation at its end, read once a run and
   * not below `lowest`: a later `?` of the run that the punctuation reaches is in it too.
   */
  #bodyEndAfter(lowest: number): number {
    if (this.#bodyEnd === -1) {
      this.#bodyEnd = this.#runEnd;
      while (this.#bodyEnd > lowest && this.#text.isAnyAt(URL_TRAILER, this.#bodyEnd - 1)) {
        this.#bodyEnd--;
      }
    }
    return this.#bodyEnd;
  }
}

/** The parts of the text that the two rules above find still shown, in order and apart. */
export function missedUrlSecretRanges(text: ScannedText): HiddenRange[] {
  return mergedRanges([...new UserInfoPass(text).ranges(), ...new QueryPass(text).ranges()]);
}
