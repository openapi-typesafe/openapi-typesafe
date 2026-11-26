import { type HiddenRange, mergedRanges, rangesBefore } from "./hidden-ranges.js";
import { redactedText, type ScannedList, type ScannedText } from "./scanned-text.js";
import { BackwardSearch, ForwardSearch } from "./text-search.js";
import {
  AUTHORITY_ENDS,
  FRAGMENT_STARTS,
  QUERY_OR_FRAGMENTS,
  QUERY_STARTS,
  RUN_ENDS,
  SLASH_RUN_ENDS,
  SPECIAL_AUTHORITY_ENDS,
  URL_TRAILER,
  USER_INFO_ENDS,
} from "./url-patterns.js";
import { missedUrlSecretRanges } from "./url-secret-backstop.js";
import { type UrlStart, urlStartsOf } from "./url-starts.js";
import { AUTHORITY_START, isParsedAuthority } from "./url-syntax.js";

/**
 * The URLs in free text (a message, a parser's code excerpt, a log line), with their secrets
 * hidden: the user info and the query of each (url-secrets.ts says why). Free text joins URLs in
 * every way (`'http://a','http://b'`, `http://a,http://b`, a YAML list), and a URL may be written
 * in any way, so the scan reads widely and hides rather than shows (ADR-033):
 * - A URL runs to the first space, double quote or angle bracket, which a serialized URL
 *   percent-encodes. A single quote does not end it, since the URL standard keeps `'` in the user
 *   info and the path (`http://tok:pa'ss@h/x`). Closing punctuation at the end of the run (`.`,
 *   `)`, `]`, a closing `'`) belongs to the message.
 * - The user info is read as the URL standard reads it when the scheme and the authority parse:
 *   it ends at the last `@` before the first `/` (also `\` for a special scheme), `?` or `#`, so
 *   a path with an `@` (`https://unpkg.com/@scope/pkg@1.0.0/x`) shows as it is. An authority that
 *   does not parse (`http://tok:pa/ss@h/x`) may hold any of these, so there the user info runs to
 *   the last `@` before the query or the fragment.
 * - The query runs to the fragment or the end of the run: whatever a list joins after it without
 *   a space is hidden with it, since a query may hold `','http://` too.
 * - A URL start in the host, the path or the fragment starts a new URL and ends the one before.
 * Hiding works on positions of the original text, so a URL read wrongly can only hide more.
 */

/** User info that holds nothing has no name and no password (`http://@h`, `http://:@h`). */
const EMPTY_PASSWORD = ":";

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
  readonly #text: ScannedText;
  readonly #starts: ScannedList<UrlStart>;
  readonly #queryOrFragment: ForwardSearch;
  readonly #authorityEnds: ForwardSearch;
  readonly #specialAuthorityEnds: ForwardSearch;
  readonly #queries: ForwardSearch;
  readonly #fragments: ForwardSearch;
  readonly #userInfoEnds: BackwardSearch;
  readonly #firstUserInfoEnds: ForwardSearch;
  readonly #runEnds: ForwardSearch;
  #runFrom = -1;
  #runEnd = -1;

  constructor(text: ScannedText) {
    this.#text = text;
    this.#starts = urlStartsOf(text);
    this.#queryOrFragment = new ForwardSearch(text, QUERY_OR_FRAGMENTS);
    this.#authorityEnds = new ForwardSearch(text, AUTHORITY_ENDS);
    this.#specialAuthorityEnds = new ForwardSearch(text, SPECIAL_AUTHORITY_ENDS);
    this.#queries = new ForwardSearch(text, QUERY_STARTS);
    this.#fragments = new ForwardSearch(text, FRAGMENT_STARTS);
    this.#userInfoEnds = new BackwardSearch(text, USER_INFO_ENDS);
    this.#firstUserInfoEnds = new ForwardSearch(text, USER_INFO_ENDS);
    this.#runEnds = new ForwardSearch(text, RUN_ENDS);
  }

  /**
   * Every part of the text to hide, in order and apart. They are handed on one URL at a time,
   * not gathered here, so no list grows with each URL.
   */
  *hiddenRanges(): Generator<HiddenRange> {
    for (let next = 0; next < this.#starts.length; ) {
      const url = this.#readUrl(next);
      yield* url.hidden;
      next = url.next;
    }
  }

  #readUrl(index: number): ReadUrl {
    const parts = this.#partsOf(index);
    const next = this.#nextUrl(index, parts);
    const hidden: HiddenRange[] = [];
    if (parts.userInfoEnd !== -1) {
      hidden.push({ start: parts.authorityStart, end: parts.userInfoEnd });
    }
    // A URL that starts later, in the host or the path, reads the same query again; the ranges
    // are merged.
    if (parts.queryStart !== -1) {
      hidden.push({ start: parts.queryStart + 1, end: parts.queryEnd });
    }
    return { hidden, next };
  }

  #partsOf(index: number): UrlParts {
    const start = this.#starts.at(index) as UrlStart;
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
   * info and query. The ones between are hidden with this URL.
   */
  #nextUrl(index: number, parts: UrlParts): number {
    const hiddenUpTo = Math.max(parts.userInfoEnd, (this.#starts.at(index) as UrlStart).index + 1);
    let next = index + 1;
    for (; next < this.#starts.length; next++) {
      const at = (this.#starts.at(next) as UrlStart).index;
      const isInQuery = parts.queryStart !== -1 && at > parts.queryStart && at < parts.queryEnd;
      // The user info and the query end by the end of the run, so a start after it is next.
      if (at >= hiddenUpTo && !isInQuery) {
        break;
      }
    }
    return next;
  }

  /**
   * Where the run of URL characters from `from` ends, less the closing punctuation at its end.
   * Every URL start in one run shares its end, so the run is read once.
   */
  #runEndFrom(from: number): number {
    if (from < this.#runFrom || from >= this.#runEnd) {
      this.#runFrom = from;
      this.#runEnd = this.#trimmedBefore(this.#runEnds.at(from), from);
    }
    return Math.max(this.#runEnd, from);
  }

  /** `end`, moved back over closing punctuation, but not before `lowest`. */
  #trimmedBefore(end: number, lowest: number): number {
    let trimmed = end;
    while (trimmed > lowest && this.#text.isAnyAt(URL_TRAILER, trimmed - 1)) {
      trimmed--;
    }
    return trimmed;
  }

  /**
   * After the scheme and the slashes that the URL standard reads before a host: two for `file:`,
   * any run of `/` and `\` for another special scheme or a bare `:/`, else `//`, which the
   * loader's rule asks of every other scheme.
   */
  #authorityStartOf(start: UrlStart): number {
    const afterScheme = start.schemeEnd;
    const slashes = this.#slashesAt(afterScheme);
    if (start.isFile) {
      return afterScheme + Math.min(slashes, AUTHORITY_START.length);
    }
    if (start.schemeEnd === start.urlStart || start.isSpecial) {
      return afterScheme + slashes;
    }
    return afterScheme + AUTHORITY_START.length;
  }

  /** The length of the run of `/` and `\` at `position`. */
  #slashesAt(position: number): number {
    const end = this.#text.indexOfAny(SLASH_RUN_ENDS, position);
    return (end === -1 ? this.#text.length : end) - position;
  }

  /**
   * Where the user info of the URL ends, or -1: its last `@` before the end of the authority as
   * the URL standard reads it, if it parses so; else its last `@` before the query or fragment.
   */
  #userInfoEnd(index: number, authorityStart: number, runEnd: number): number {
    const start = this.#starts.at(index) as UrlStart;
    if (this.#hasNoHost(start, authorityStart)) {
      return -1;
    }
    const ends = start.isSpecial ? this.#specialAuthorityEnds : this.#authorityEnds;
    const authorityEnd = Math.min(ends.at(authorityStart), runEnd);
    const queryEnd = Math.min(this.#queryOrFragment.at(authorityStart), runEnd);
    // With no `@` before the query there is no user info however the authority reads, so most
    // URLs skip `URL.canParse`, which costs more than the rest of the scan.
    if (this.#firstUserInfoEnds.at(authorityStart) >= queryEnd) {
      return -1;
    }
    const end = this.#parses(index, authorityStart, authorityEnd) ? authorityEnd : queryEnd;
    const at = this.#userInfoEnds.before(end);
    if (at < authorityStart) {
      return -1;
    }
    return this.#isEmptyUserInfo(authorityStart, at) ? -1 : at;
  }

  /** Whether the user info from `start` to `end` is empty or a lone `:`. */
  #isEmptyUserInfo(start: number, end: number): boolean {
    const length = end - start;
    return (
      length === 0 ||
      (length === EMPTY_PASSWORD.length && this.#text.startsWith(EMPTY_PASSWORD, start))
    );
  }

  /** Whether the URL has no host at all: `file:` with fewer than two slashes (`file:/a@b`). */
  #hasNoHost(start: UrlStart, authorityStart: number): boolean {
    const slashes = authorityStart - start.schemeEnd;
    return start.isFile && slashes < AUTHORITY_START.length;
  }

  /**
   * Whether the URL's scheme and authority parse. A bare `:/` has no scheme, so `URL.canParse`
   * never accepts it. A URL start inside the authority counts as a failure: the authority is read
   * only up to it, since reading it to its end for every start in it (`http://ahttp:bhttp:c…`)
   * would make the scan quadratic, and a cut authority may parse where the whole one does not.
   */
  #parses(index: number, authorityStart: number, authorityEnd: number): boolean {
    const start = this.#starts.at(index) as UrlStart;
    // A read scheme inside this scheme (`xhttp://`) starts before the authority and cuts nothing.
    let next = index + 1;
    while ((this.#starts.at(next)?.index ?? Number.POSITIVE_INFINITY) < authorityStart) {
      next++;
    }
    const nextStart = this.#starts.at(next)?.index ?? this.#text.length;
    if (nextStart < authorityEnd) {
      return false;
    }
    const scheme = { start: start.urlStart, end: start.schemeEnd };
    return this.#text.holds(isParsedAuthority, scheme, {
      start: authorityStart,
      end: authorityEnd,
    });
  }
}

/**
 * The parts of the text that the scan alone hides, in order and apart. The scan yields them so;
 * they are merged all the same, so the backstop does not depend on how the scan reads.
 */
export function scannedUrlSecretRanges(text: ScannedText): HiddenRange[] {
  return mergedRanges(new UrlSecretScan(text).hiddenRanges());
}

/**
 * `scanned`, and what the backstop pass (url-secret-backstop.ts) still finds in the text with
 * `scanned` hidden, as ranges of `text`: what the backstop guarantees holds whatever was scanned.
 */
export function backedUpRanges(text: ScannedText, scanned: readonly HiddenRange[]): HiddenRange[] {
  const missed = missedUrlSecretRanges(text.withHidden(scanned));
  return mergedRanges([...scanned, ...rangesBefore(text.listOf(scanned), missed)]);
}

/** The parts of the text that hold the user info or the query of a URL, in order and apart. */
export function urlSecretRanges(text: ScannedText): HiddenRange[] {
  return backedUpRanges(text, scannedUrlSecretRanges(text));
}

/** The text with the user info and the query of every URL in it replaced by `***`. */
export function redactUrlSecrets(message: string): string {
  return redactedText(message, urlSecretRanges);
}
