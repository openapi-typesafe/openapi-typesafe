import {
  applyHiddenRanges,
  type HiddenRange,
  mergedRanges,
  rangesBefore,
} from "./hidden-ranges.js";
import {
  BackwardSearch,
  ForwardSearch,
  literalPattern,
  UNMETERED,
  type WorkMeter,
} from "./text-search.js";
import { missedUrlSecretRanges } from "./url-secret-backstop.js";
import { type UrlStart, urlStartsOf } from "./url-starts.js";
import {
  AUTHORITY_END,
  AUTHORITY_START,
  FILE_SCHEME,
  FRAGMENT_START,
  QUERY_OR_FRAGMENT,
  QUERY_START,
  SPECIAL_AUTHORITY_END,
  SPECIAL_SCHEMES,
  URL_TRAILERS,
  USER_INFO_END,
} from "./url-syntax.js";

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

const URL_RUN = /[^\s"<>]*/y;
/** User info that holds nothing: no name and no password (`http://@h`, `http://:@h`). */
const EMPTY_USER_INFO: ReadonlySet<string> = new Set(["", ":"]);
const SLASH_RUN = /[/\\]*/y;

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
  readonly #queryOrFragment: ForwardSearch;
  readonly #authorityEnds: ForwardSearch;
  readonly #specialAuthorityEnds: ForwardSearch;
  readonly #queries: ForwardSearch;
  readonly #fragments: ForwardSearch;
  readonly #userInfoEnds: BackwardSearch;
  readonly #firstUserInfoEnds: ForwardSearch;
  readonly #meter: WorkMeter;
  #runFrom = -1;
  #runEnd = -1;

  constructor(text: string, meter: WorkMeter) {
    this.#text = text;
    this.#meter = meter;
    this.#starts = urlStartsOf(text);
    this.#queryOrFragment = new ForwardSearch(text, QUERY_OR_FRAGMENT, meter);
    this.#authorityEnds = new ForwardSearch(text, AUTHORITY_END, meter);
    this.#specialAuthorityEnds = new ForwardSearch(text, SPECIAL_AUTHORITY_END, meter);
    this.#queries = new ForwardSearch(text, literalPattern(QUERY_START), meter);
    this.#fragments = new ForwardSearch(text, literalPattern(FRAGMENT_START), meter);
    this.#userInfoEnds = new BackwardSearch(text, literalPattern(USER_INFO_END), meter);
    this.#firstUserInfoEnds = new ForwardSearch(text, literalPattern(USER_INFO_END), meter);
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
   * info and query. The ones between are hidden with this URL.
   */
  #nextUrl(index: number, parts: UrlParts): number {
    const hiddenUpTo = Math.max(parts.userInfoEnd, (this.#starts[index] as UrlStart).index + 1);
    let next = index + 1;
    for (; next < this.#starts.length; next++) {
      const at = (this.#starts[next] as UrlStart).index;
      const isInQuery = parts.queryStart !== -1 && at > parts.queryStart && at < parts.queryEnd;
      // The user info and the query end by the end of the run, so a start after it is next.
      if (at >= hiddenUpTo && !isInQuery) {
        break;
      }
    }
    this.#meter.count(next - index);
    return next;
  }

  /**
   * Where the run of URL characters from `from` ends, less the closing punctuation at its end.
   * Every URL start in one run shares its end, so the run is read once.
   */
  #runEndFrom(from: number): number {
    if (from < this.#runFrom || from >= this.#runEnd) {
      URL_RUN.lastIndex = from;
      URL_RUN.exec(this.#text);
      this.#meter.count(URL_RUN.lastIndex - from + 1);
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
    this.#meter.count(end - trimmed + 1);
    return trimmed;
  }

  /**
   * After the scheme and the slashes that the URL standard reads before a host: two for `file:`,
   * any run of `/` and `\` for another special scheme or a bare `:/`, else `//`, which the
   * loader's rule asks of every other scheme.
   */
  #authorityStartOf(start: UrlStart): number {
    const afterScheme = start.urlStart + start.scheme.length;
    const slashes = this.#slashesAt(afterScheme);
    if (start.scheme === FILE_SCHEME) {
      return afterScheme + Math.min(slashes.length, AUTHORITY_START.length);
    }
    if (start.scheme === "" || SPECIAL_SCHEMES.has(start.scheme)) {
      return afterScheme + slashes.length;
    }
    return afterScheme + AUTHORITY_START.length;
  }

  /** The run of `/` and `\` at `position`. */
  #slashesAt(position: number): string {
    SLASH_RUN.lastIndex = position;
    const slashes = SLASH_RUN.exec(this.#text)?.[0] ?? "";
    this.#meter.count(slashes.length + 1);
    return slashes;
  }

  /**
   * Where the user info of the URL ends, or -1: its last `@` before the end of the authority as
   * the URL standard reads it, if it parses so; else its last `@` before the query or fragment.
   */
  #userInfoEnd(index: number, authorityStart: number, runEnd: number): number {
    const start = this.#starts[index] as UrlStart;
    if (this.#hasNoHost(start, authorityStart)) {
      return -1;
    }
    const ends = SPECIAL_SCHEMES.has(start.scheme)
      ? this.#specialAuthorityEnds
      : this.#authorityEnds;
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
    this.#meter.count(at - authorityStart + 1);
    return EMPTY_USER_INFO.has(this.#text.slice(authorityStart, at)) ? -1 : at;
  }

  /** Whether the URL has no host at all: `file:` with fewer than two slashes (`file:/a@b`). */
  #hasNoHost(start: UrlStart, authorityStart: number): boolean {
    const slashes = authorityStart - start.urlStart - start.scheme.length;
    return start.scheme === FILE_SCHEME && slashes < AUTHORITY_START.length;
  }

  /**
   * Whether the URL's scheme and authority parse. A bare `:/` has no scheme, so `URL.canParse`
   * never accepts it. A URL start inside the authority counts as a failure: the authority is read
   * only up to it, since reading it to its end for every start in it (`http://ahttp:bhttp:c…`)
   * would make the scan quadratic, and a cut authority may parse where the whole one does not.
   */
  #parses(index: number, authorityStart: number, authorityEnd: number): boolean {
    const start = this.#starts[index] as UrlStart;
    // A read scheme inside this scheme (`xhttp://`) starts before the authority and cuts nothing.
    let next = index + 1;
    while ((this.#starts[next]?.index ?? Number.POSITIVE_INFINITY) < authorityStart) {
      next++;
    }
    this.#meter.count(next - index);
    const nextStart = this.#starts[next]?.index ?? this.#text.length;
    if (nextStart < authorityEnd) {
      return false;
    }
    const authority = this.#text.slice(authorityStart, authorityEnd);
    this.#meter.count(authority.length + 1);
    return URL.canParse(`${start.scheme}${AUTHORITY_START}${authority}`);
  }
}

/**
 * The parts of the text that the scan alone hides, in order and apart. The scan yields them so;
 * they are merged all the same, so the backstop does not depend on how the scan reads.
 */
export function scannedUrlSecretRanges(text: string, meter = UNMETERED): HiddenRange[] {
  return mergedRanges(new UrlSecretScan(text, meter).hiddenRanges());
}

/**
 * `scanned`, and what the backstop pass (url-secret-backstop.ts) still finds in the text with
 * `scanned` hidden, as ranges of `text`: what the backstop guarantees holds whatever was scanned.
 */
export function backedUpRanges(
  text: string,
  scanned: readonly HiddenRange[],
  meter = UNMETERED,
): HiddenRange[] {
  const missed = missedUrlSecretRanges(applyHiddenRanges(text, scanned), meter);
  return mergedRanges([...scanned, ...rangesBefore(scanned, missed)]);
}

/**
 * The parts of the text that hold the user info or the query of a URL, in order and apart.
 * `meter` counts the work of the scan and the backstop.
 */
export function urlSecretRanges(text: string, meter = UNMETERED): HiddenRange[] {
  return backedUpRanges(text, scannedUrlSecretRanges(text, meter), meter);
}

/** The text with the user info and the query of every URL in it replaced by `***`. */
export function redactUrlSecrets(text: string): string {
  return applyHiddenRanges(text, urlSecretRanges(text));
}
