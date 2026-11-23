import { hasUrlScheme } from "./location-text.js";
import { AUTHORITY_START, isDriveColon } from "./url-syntax.js";

/** Where URLs start in free text, by the rule the loader reads every location with. */

/**
 * Where a URL may start: a scheme at the start of a run of scheme characters, so a scheme is
 * never read from the middle of a word, or a `:` with a slash or backslash after it that no such
 * scheme starts (`1http://h`, `a://h`, `node:/x`), unless it is a drive (`C:\dir`).
 */
const URL_START = /(?<![a-z\d+.-])[a-z][a-z\d+.-]+:|:[/\\]/gi;
const BARE_AUTHORITY_START = /^:[/\\]$/;
const AUTHORITY_SLASHES: ReadonlySet<string> = new Set(["/", "\\"]);
const AUTHORITY_START_LENGTH = AUTHORITY_START.length;

/**
 * A scheme the loader reads without `//`, wherever it stands: text glued to a URL (`yhttp:h/x`,
 * `1http:h`, `%40http:h`) must not hide it, and reading too much only hides more. The other
 * special schemes start a URL glued to text too (`LNws://u:p@h`, which the scheme of the whole
 * word, `lnws:`, reads as a path), when a slash follows: `news:a@b` names no host.
 */
const READ_SCHEME = /(?:https?|file):|(?:wss?|ftp):(?=[/\\])/gi;

/** A place where a URL starts: `scheme` is in lowercase, empty for a bare `:/` or `:\`. */
export interface UrlStart {
  readonly index: number;
  readonly urlStart: number;
  readonly scheme: string;
}

/** A start at a bare `:` with slashes after it: what follows them reads as an authority. */
function bareStartAt(colon: number): UrlStart {
  return { index: colon, urlStart: colon + 1, scheme: "" };
}

/**
 * The URL start of a match of `URL_START`: a scheme by the loader's rule, or else the colon of
 * the match when a slash or backslash follows it (`node:/x`), as any `:/` in free text but a
 * drive may name an authority.
 */
function urlStartOf(text: string, start: string, index: number): UrlStart | undefined {
  if (BARE_AUTHORITY_START.test(start)) {
    return isDriveColon(text, index) ? undefined : bareStartAt(index);
  }
  // The scheme and the two characters after it are all that the rule reads; a longer slice for
  // each candidate would make the scan quadratic.
  const end = index + start.length + AUTHORITY_START_LENGTH;
  if (hasUrlScheme(text.slice(index, end))) {
    return { index, urlStart: index, scheme: start.toLowerCase() };
  }
  const colon = index + start.length - 1;
  return AUTHORITY_SLASHES.has(text.charAt(colon + 1)) ? bareStartAt(colon) : undefined;
}

/** The URL starts by `URL_START`, in order. */
function schemeStartsOf(text: string): UrlStart[] {
  const starts: UrlStart[] = [];
  for (const match of text.matchAll(URL_START)) {
    const start = urlStartOf(text, match[0], match.index);
    if (start !== undefined) {
      starts.push(start);
    }
  }
  return starts;
}

/** The read schemes of the text, in order. */
function readStartsOf(text: string): UrlStart[] {
  return Array.from(text.matchAll(READ_SCHEME), (match) => ({
    index: match.index,
    urlStart: match.index,
    scheme: match[0].toLowerCase(),
  }));
}

/**
 * Every place in the text where a URL starts, in order, one per index. A read scheme inside a
 * longer scheme (`xhttp://`) reads the same authority again, which only hides the same parts.
 */
export function urlStartsOf(text: string): UrlStart[] {
  const schemeStarts = schemeStartsOf(text);
  const readStarts = readStartsOf(text);
  const starts: UrlStart[] = [];
  let scheme = 0;
  let read = 0;
  while (scheme < schemeStarts.length || read < readStarts.length) {
    const fromScheme = schemeStarts[scheme];
    const fromRead = readStarts[read];
    const schemeIndex = fromScheme?.index ?? Number.POSITIVE_INFINITY;
    const readIndex = fromRead?.index ?? Number.POSITIVE_INFINITY;
    if (schemeIndex <= readIndex) {
      starts.push(fromScheme as UrlStart);
      scheme++;
      read += schemeIndex === readIndex ? 1 : 0;
    } else {
      starts.push(fromRead as UrlStart);
      read++;
    }
  }
  return starts;
}
