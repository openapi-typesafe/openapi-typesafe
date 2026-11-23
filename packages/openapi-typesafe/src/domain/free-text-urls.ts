import {
  applyHiddenRanges,
  type HiddenRange,
  mergedRanges,
  rangesBefore,
} from "./hidden-ranges.js";
import { BackwardSearch, ForwardSearch } from "./text-search.js";
import { missedUrlSecretRanges } from "./url-secret-backstop.js";
import { type UrlStart, urlStartsOf } from "./url-starts.js";
import {
  AUTHORITY_END,
  AUTHORITY_START,
  QUERY_OR_FRAGMENT,
  SPECIAL_AUTHORITY_END,
  SPECIAL_SCHEMES,
} from "./url-syntax.js";

/**
 * The URLs in free text (a message, a parser's code excerpt, a log line), with their secrets
 * hidden: the user info and the query of each (url-secrets.ts says why). Free text joins URLs in
 * every way (`'http://a','http://b'`, `http://a,http://b`, a YAML list), so each URL start the
 * loader's rule accepts is read, also one that the text before it would take as part of a URL:
 * - A URL runs to the first space, double quote or angle bracket, which a serialized URL
 *   percent-encodes. A single quote does not end it, since the URL standard keeps `'` in the user
 *   info and the path (`http://tok:pa'ss@h/x`). Closing punctuation at the end of the run (`.`,
 *   `)`, `]`, a closing `'`) belongs to the message.
 * - A later URL start inside the user info or the query of a URL is hidden with it (a password
 *   may hold `','http://`, a query `?next=http://h/b`). Anywhere else, in the host, the path or
 *   the fragment, it starts a new URL and ends the one before; so does one in the query that
 *   follows a closing quote (`'http://a?k=1','http://b'`), which lists, not queries, put there.
 * Hiding works on positions of the original text, so a URL read wrongly can only hide more.
 */

const AUTHORITY_START_LENGTH = AUTHORITY_START.length;
const URL_RUN = /[^\s"<>]*/y;
/**
 * What the text puts after a URL, not the URL: punctuation that closes a sentence, a bracket or a
 * quote, and the opening of the next item of a list (`'],['`).
 */
const URL_TRAILERS: ReadonlySet<string> = new Set([
  ...[".", ",", ":", ";", "!", "?", "'"],
  ...[")", "]", "}", "(", "[", "{"],
]);
const QUOTE = "'";
/** What a list puts between the closing quote of one URL and the next (`','`, `'];`, `'],['`). */
const LIST_PUNCTUATION: ReadonlySet<string> = new Set([",", ";", ")", "]", "}", "(", "[", "{"]);
const AUTHORITY_SLASHES: ReadonlySet<string> = new Set(["/", "\\"]);
const USER_INFO_END = /@/;
const QUERY_START = /\?/;
const FRAGMENT_START = /#/;
/** User info the URL parser reads as empty: no name and no password (`http://@h`, `http://:@h`). */
const EMPTY_USER_INFO: ReadonlySet<string> = new Set(["", ":"]);
/** Stands for any user info when a URL is parsed only to read its host. */
const USER_INFO_PLACEHOLDER = "u@";

/** One URL read from the text: what it hides, and the next URL start to read. */
interface ReadUrl {
  readonly hidden: readonly HiddenRange[];
  readonly next: number;
}

/** The authority and query of one URL, as positions in the text. */
interface UrlParts {
  readonly authorityStart: number;
  readonly runEnd: number;
  readonly userInfoEnd: number;
  readonly queryStart: number;
  readonly queryEnd: number;
}

/** The secrets of the URLs in one text, found left to right in linear time. */
class UrlSecretScan {
  readonly #text: string;
  readonly #starts: readonly UrlStart[];
  readonly #specialEnds: ForwardSearch;
  readonly #otherEnds: ForwardSearch;
  readonly #queryOrFragment: ForwardSearch;
  readonly #queries: ForwardSearch;
  readonly #fragments: ForwardSearch;
  readonly #specialUserInfo: BackwardSearch;
  readonly #otherUserInfo: BackwardSearch;
  readonly #unparsedUserInfo: BackwardSearch;
  #runFrom = -1;
  #runEnd = -1;

  constructor(text: string) {
    this.#text = text;
    this.#starts = urlStartsOf(text);
    this.#specialEnds = new ForwardSearch(text, SPECIAL_AUTHORITY_END);
    this.#otherEnds = new ForwardSearch(text, AUTHORITY_END);
    this.#queryOrFragment = new ForwardSearch(text, QUERY_OR_FRAGMENT);
    this.#queries = new ForwardSearch(text, QUERY_START);
    this.#fragments = new ForwardSearch(text, FRAGMENT_START);
    this.#specialUserInfo = new BackwardSearch(text, USER_INFO_END);
    this.#otherUserInfo = new BackwardSearch(text, USER_INFO_END);
    this.#unparsedUserInfo = new BackwardSearch(text, USER_INFO_END);
  }

  /** Every part of the text to hide, in order and apart. */
  hiddenRanges(): HiddenRange[] {
    const hidden: HiddenRange[] = [];
    for (let next = 0; next < this.#starts.length; ) {
      const url = this.#readUrl(next);
      hidden.push(...url.hidden);
      next = url.next;
    }
    return hidden;
  }

  #readUrl(index: number): ReadUrl {
    const parts = this.#partsOf(index);
    const next = this.#nextUrl(index, parts);
    const nextIndex = this.#starts[next]?.index ?? this.#text.length;
    const end =
      nextIndex < parts.runEnd
        ? this.#trimmedBefore(nextIndex, parts.authorityStart)
        : parts.runEnd;
    const hidden: HiddenRange[] = [];
    if (parts.userInfoEnd !== -1) {
      hidden.push({ start: parts.authorityStart, end: parts.userInfoEnd });
    }
    if (parts.queryStart !== -1 && parts.queryStart < end) {
      hidden.push({ start: parts.queryStart + 1, end: Math.min(parts.queryEnd, end) });
    }
    return { hidden, next };
  }

  #partsOf(index: number): UrlParts {
    const start = this.#starts[index] as UrlStart;
    const runEnd = this.#runEndFrom(start.urlStart);
    const authorityStart = Math.min(this.#authorityStartOf(start), runEnd);
    const userInfoEnd = this.#userInfoEnd(index, authorityStart, runEnd);
    const query = this.#queries.at(authorityStart);
    const fragment = Math.min(this.#fragments.at(authorityStart), runEnd);
    const queryStart = query < fragment ? query : -1;
    return { authorityStart, runEnd, userInfoEnd, queryStart, queryEnd: fragment };
  }

  /**
   * The next URL start to read after the URL at `index`: the first later one outside its user
   * info and query, or one in its query after a closing quote. The ones between are hidden with
   * this URL.
   */
  #nextUrl(index: number, parts: UrlParts): number {
    const hiddenUpTo = Math.max(parts.userInfoEnd, (this.#starts[index] as UrlStart).index + 1);
    let next = index + 1;
    for (; next < this.#starts.length; next++) {
      const at = (this.#starts[next] as UrlStart).index;
      if (at >= parts.runEnd) {
        return next;
      }
      const isInQuery = parts.queryStart !== -1 && at > parts.queryStart && at < parts.queryEnd;
      const isHidden = at < hiddenUpTo || isInQuery;
      if (!isHidden || (isInQuery && this.#followsClosingQuote(at, parts.queryStart))) {
        return next;
      }
    }
    return next;
  }

  /**
   * Whether `at` follows a quote that closes a URL and the punctuation of a list, with or without
   * the quote that opens the next one: `','`, `',`, `'];`, `'],['` and the like. A quote alone
   * does not count: a query value may be quoted (`?k='TOKEN.http://h'`).
   */
  #followsClosingQuote(at: number, lowest: number): boolean {
    const afterPunctuation = this.#text.charAt(at - 1) === QUOTE ? at - 1 : at;
    let before = afterPunctuation - 1;
    while (before > lowest && LIST_PUNCTUATION.has(this.#text.charAt(before))) {
      before--;
    }
    return before < afterPunctuation - 1 && this.#text.charAt(before) === QUOTE;
  }

  /**
   * Where the run of URL characters from `from` ends, less the closing punctuation at its end.
   * Every URL start in one run shares its end, so the run is read once.
   */
  #runEndFrom(from: number): number {
    if (from < this.#runFrom || from >= this.#runEnd) {
      URL_RUN.lastIndex = from;
      URL_RUN.exec(this.#text);
      this.#runFrom = from;
      this.#runEnd = this.#trimmedBefore(URL_RUN.lastIndex, from);
    }
    return Math.max(this.#runEnd, from);
  }

  /** `end`, moved back over closing punctuation, but not before `lowest`. */
  #trimmedBefore(end: number, lowest: number): number {
    let trimmed = end;
    while (trimmed > lowest && URL_TRAILERS.has(this.#text.charAt(trimmed - 1))) {
      trimmed--;
    }
    return trimmed;
  }

  /** After the scheme and the slashes that the URL standard reads before a host. */
  #authorityStartOf(start: UrlStart): number {
    const afterScheme = start.urlStart + start.scheme.length;
    if (!SPECIAL_SCHEMES.has(start.scheme)) {
      const hasSlashes = this.#text.startsWith(AUTHORITY_START, afterScheme);
      return hasSlashes ? afterScheme + AUTHORITY_START_LENGTH : afterScheme;
    }
    let position = afterScheme;
    while (AUTHORITY_SLASHES.has(this.#text.charAt(position))) {
      position++;
    }
    return position;
  }

  /**
   * Where the user info of the URL ends, its last `@`, or -1: as the URL parser reads the
   * authority when the URL parses, else everything to the last `@` before the query
   * (url-secrets.ts).
   */
  #userInfoEnd(index: number, authorityStart: number, runEnd: number): number {
    const start = this.#starts[index] as UrlStart;
    const isSpecial = SPECIAL_SCHEMES.has(start.scheme);
    const ends = isSpecial ? this.#specialEnds : this.#otherEnds;
    const authorityEnd = Math.min(ends.at(authorityStart), runEnd);
    const userInfo = isSpecial ? this.#specialUserInfo : this.#otherUserInfo;
    const at = userInfo.before(authorityEnd);
    const parsedEnd = at < authorityStart ? -1 : at;
    const hostStart = parsedEnd === -1 ? authorityStart : parsedEnd + 1;
    // A URL start in the host cuts what is read of it, and a cut host may parse where the whole
    // one would not (`http://tokhttp:SECRET/x@h`), so a cut authority counts as one that does not.
    const hostEnd = this.#nextStartFrom(index, hostStart);
    const isWhole = hostEnd >= authorityEnd;
    if (isWhole && this.#parses(start.scheme, hostStart, authorityEnd, parsedEnd !== -1)) {
      const text = this.#text.slice(authorityStart, Math.max(parsedEnd, authorityStart));
      return parsedEnd === -1 || EMPTY_USER_INFO.has(text) ? -1 : parsedEnd;
    }
    const unparsedEnd = Math.min(this.#queryOrFragment.at(authorityStart), runEnd);
    const unparsed = this.#unparsedUserInfo.before(unparsedEnd);
    return unparsed < authorityStart ? -1 : unparsed;
  }

  /**
   * Where the first URL start after `index` at or after `from` is. A host is read only up to it:
   * a URL start there ends this URL, and reading the host to its end for every start in one run
   * would make the scan quadratic.
   */
  #nextStartFrom(index: number, from: number): number {
    let next = index + 1;
    while (next < this.#starts.length && (this.#starts[next] as UrlStart).index < from) {
      next++;
    }
    return this.#starts[next]?.index ?? this.#text.length;
  }

  /**
   * Whether a URL of this scheme, with user info or not, and this host (and port) parses: the
   * rest of a URL never makes it fail, and the user info only by being there (`file:`). A bare
   * `://` has no scheme, so it never parses.
   */
  #parses(scheme: string, hostStart: number, hostEnd: number, hasUserInfo: boolean): boolean {
    const host = this.#text.slice(hostStart, Math.max(hostStart, hostEnd));
    const userInfo = hasUserInfo ? USER_INFO_PLACEHOLDER : "";
    return URL.canParse(`${scheme}${AUTHORITY_START}${userInfo}${host}`);
  }
}

/**
 * The parts of the text that hold the user info or the query of a URL, in order and apart: what
 * the scan finds, and what the backstop pass (url-secret-backstop.ts) still finds in the text the
 * scan made, so what the backstop guarantees holds whatever the scan reads.
 */
export function urlSecretRanges(text: string): HiddenRange[] {
  // The scan yields its ranges in order and apart; they are merged all the same, so the backstop
  // does not depend on how the scan reads.
  const scanned = mergedRanges(new UrlSecretScan(text).hiddenRanges());
  const missed = missedUrlSecretRanges(applyHiddenRanges(text, scanned));
  return mergedRanges([...scanned, ...rangesBefore(scanned, missed)]);
}

/** The text with the user info and the query of every URL in it replaced by `***`. */
export function redactUrlSecrets(text: string): string {
  return applyHiddenRanges(text, urlSecretRanges(text));
}
