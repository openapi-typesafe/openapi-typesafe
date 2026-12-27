import type { ScannedList, ScannedText, TextMatch } from "./scanned-text.js";
import {
  AUTHORITY_SLASH,
  DRIVE_LETTER,
  DRIVE_SEPARATOR,
  FILE_SCHEME_START,
  READ_SCHEME,
  READ_SCHEME_STARTS,
  SCHEME_CHARACTER,
  SPECIAL_SCHEME,
  URL_STARTS,
} from "./url-patterns.js";
import { AUTHORITY_START } from "./url-syntax.js";

/** Where URLs start in free text, by the rule the loader reads every location with. */

const COLON = ":";

/**
 * A place where a URL starts. Its scheme, with the colon, runs from `urlStart` to `schemeEnd`;
 * it is empty for a bare `:/` or `:\`.
 */
export interface UrlStart {
  readonly index: number;
  readonly urlStart: number;
  readonly schemeEnd: number;
  readonly isSpecial: boolean;
  readonly isFile: boolean;
}

/**
 * Whether the `:` at `colon` is the colon of a Windows drive (`C:\Users`, `C:/Users`, also in
 * `file:///C:/x`, and `C:\\Users` as JSON and quoted YAML escape it): a single letter before it,
 * and one slash or backslash, or an escaped backslash, after it that is not followed by another.
 * A drive path names no authority, so it is never a URL start or user info.
 */
export function isDriveColon(text: ScannedText, colon: number): boolean {
  if (!text.isAnyAt(DRIVE_LETTER, colon - 1) || text.isAnyAt(SCHEME_CHARACTER, colon - 2)) {
    return false;
  }
  return text.isAt(DRIVE_SEPARATOR, colon + 1);
}

/** A start at a bare `:` with slashes after it: what follows them reads as an authority. */
function bareStartAt(colon: number): UrlStart {
  const urlStart = colon + 1;
  return { index: colon, urlStart, schemeEnd: urlStart, isSpecial: false, isFile: false };
}

/**
 * A start at the scheme that runs, with its colon, from `start` to `end`. A pattern of schemes
 * ends with their colon, so it matches at `start` only when the scheme is one of them.
 */
function schemeStartOf(text: ScannedText, start: number, end: number): UrlStart {
  const isSpecial = text.isAt(SPECIAL_SCHEME, start);
  const isFile = isSpecial && text.isAt(FILE_SCHEME_START, start);
  return { index: start, urlStart: start, schemeEnd: end, isSpecial, isFile };
}

/**
 * The URL start of a match of `URL_STARTS`: a scheme by the loader's rule, or else the colon of
 * the match when a slash or backslash follows it (`node:/x`), as any `:/` in free text but a
 * drive may name an authority.
 */
function urlStartOf(text: ScannedText, match: TextMatch): UrlStart | undefined {
  // A match that starts with its colon is a bare `:/` or `:\`; a scheme starts with a letter.
  if (text.startsWith(COLON, match.index)) {
    return isDriveColon(text, match.index) ? undefined : bareStartAt(match.index);
  }
  // The loader's rule (`hasUrlScheme`): a scheme it reads, or any scheme before `//`.
  if (text.isAt(READ_SCHEME, match.index) || text.startsWith(AUTHORITY_START, match.end)) {
    return schemeStartOf(text, match.index, match.end);
  }
  const colon = match.end - COLON.length;
  return text.isAnyAt(AUTHORITY_SLASH, colon + 1) ? bareStartAt(colon) : undefined;
}

/**
 * Adds to `starts` the read schemes from `read` on that start before `index`, in order, and
 * gives the first one after it. One at `index` is dropped: the start there stays.
 */
function addReadStartsBefore(
  text: ScannedText,
  starts: ScannedList<UrlStart>,
  read: TextMatch | null,
  index: number,
): TextMatch | null {
  let next = read;
  while (next !== null && next.index <= index) {
    if (next.index < index) {
      starts.add(schemeStartOf(text, next.index, next.end));
    }
    next = text.find(READ_SCHEME_STARTS, next.end);
  }
  return next;
}

/**
 * Every place in the text where a URL starts, in order, one per index, as a list whose reads
 * count with the text's: the starts by `URL_STARTS` and the read schemes, merged. A read scheme
 * inside a longer scheme (`xhttp://`) reads the same authority again, which only hides the same
 * parts.
 */
export function urlStartsOf(text: ScannedText): ScannedList<UrlStart> {
  const starts = text.listOf<UrlStart>([]);
  let read = text.find(READ_SCHEME_STARTS, 0);
  for (let match = text.find(URL_STARTS, 0); match !== null; ) {
    const start = urlStartOf(text, match);
    if (start !== undefined) {
      read = addReadStartsBefore(text, starts, read, start.index);
      starts.add(start);
    }
    match = text.find(URL_STARTS, match.end);
  }
  addReadStartsBefore(text, starts, read, Number.POSITIVE_INFINITY);
  return starts;
}
