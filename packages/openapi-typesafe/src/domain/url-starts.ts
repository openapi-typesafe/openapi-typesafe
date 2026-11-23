import { hasUrlScheme } from "./location-text.js";
import { AUTHORITY_START } from "./url-syntax.js";

/** Where URLs start in free text, by the rule the loader reads every location with. */

/**
 * Where a URL may start: a scheme at the start of a run of scheme characters, so a scheme is
 * never read from the middle of a word, or a `://` that no scheme of two or more characters
 * starts (`1http://h`, `a://h`).
 */
const URL_START = /(?<![a-z\d+.-])[a-z][a-z\d+.-]+:|:\/\//gi;
const BARE_AUTHORITY_START = "://";
const AUTHORITY_START_LENGTH = AUTHORITY_START.length;

/** A place where a URL starts: `scheme` is in lowercase, empty for a bare `://`. */
export interface UrlStart {
  readonly index: number;
  readonly urlStart: number;
  readonly scheme: string;
}

/** Whether a URL starts at `index` of the text: a scheme by the loader's rule, or a `://`. */
function isUrlStart(text: string, start: string, index: number): boolean {
  // The scheme and the two characters after it are all that the rule reads; a longer slice for
  // each candidate would make the scan quadratic.
  const end = index + start.length + AUTHORITY_START_LENGTH;
  return start === BARE_AUTHORITY_START || hasUrlScheme(text.slice(index, end));
}

/**
 * A scheme the loader reads without `//`, wherever it stands: text glued to a URL (`yhttp:h/x`,
 * `1http:h`, `%40http:h`) must not hide it, and reading too much only hides more.
 */
const READ_SCHEME = /(?:https?|file):/gi;

/** The URL start of a match of `URL_START`, if a URL starts there. */
function urlStartOf(text: string, start: string, index: number): UrlStart | undefined {
  if (!isUrlStart(text, start, index)) {
    return undefined;
  }
  // A bare `://` keeps its colon outside the URL, so the rest reads as an authority after `//`.
  const isBare = start === BARE_AUTHORITY_START;
  const urlStart = isBare ? index + 1 : index;
  return { index, urlStart, scheme: isBare ? "" : start.toLowerCase() };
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

/**
 * Every place in the text where a URL starts, in order. A read scheme inside another start
 * (`http://`, `xhttp://`) reads the same authority again, which only hides the same parts.
 */
export function urlStartsOf(text: string): UrlStart[] {
  const readStarts = Array.from(text.matchAll(READ_SCHEME), (match) => ({
    index: match.index,
    urlStart: match.index,
    scheme: match[0].toLowerCase(),
  }));
  return [...schemeStartsOf(text), ...readStarts].sort(
    (first, second) => first.index - second.index,
  );
}
