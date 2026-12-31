/**
 * Secrets in URLs that the report and the log would copy from the project: the user info
 * (`https://user:password@host`, `git+https://token@host`) and the query (`?api_key=…`,
 * `?X-Amz-Signature=…`). The files and the findings keep them; each way out (the report, the log,
 * the message of a failure) hides them in all it writes, so no step can forget it: a CI log or a
 * temporary log file is a new place for a secret.
 *
 * The rule is that of openapi-typesafe (its url-secrets.ts and free-text-urls.ts): more is hidden,
 * not less. No name tells which part of a query is secret, so the whole query is hidden; the path
 * and the fragment stay. The user info ends at the last `@` of the authority. An authority that
 * does not parse as a host (`user:pa` of `https://user:pa/ss@host`, whose port is no number) says
 * that a `/` belongs to the password, and then the user info runs to the last `@` before the
 * query. Where it does parse (`https://user:12/ss@host`), nothing tells the password from a path.
 */

const SCHEME_SEPARATOR = "://";
const HIDDEN = "***";
const USER_INFO_END = "@";
const PATH_START = "/";
const QUERY_START = "?";
/** Any host reads the same behind it, and it takes no host that another scheme refuses. */
const PARSED_SCHEME = "https://";
/**
 * What ends the authority and the path of a URL. A quote does not: a word is shown as the file
 * writes it, and a shell may quote only the password.
 */
const PATH_END_RE = /[?#\s]/;
const QUERY_END_RE = /[#\s]/;
/** Closing punctuation at the end of a query belongs to the text around the URL. */
const TRAILER_RE = /[.,:;!?'")\]}`]/;

/** The index of the first character from `start` that `end` matches, or the text's length. */
function endOf(text: string, start: number, end: RegExp): number {
  let at = start;
  while (at < text.length && !end.test(text.charAt(at))) {
    at += 1;
  }
  return at;
}

/** Text without spaces up to a query or a fragment, where URLs may follow each other. */
interface UrlRun {
  readonly end: number;
  readonly lastUserInfoEnd: number;
}

function runFrom(text: string, start: number): UrlRun {
  const end = endOf(text, start, PATH_END_RE);
  const at = text.slice(start, end).lastIndexOf(USER_INFO_END);
  return { end, lastUserInfoEnd: at === -1 ? -1 : start + at };
}

/** Where the authority that starts at `start` ends: at its path, or with the run. */
function authorityEnd(text: string, start: number, run: UrlRun): number {
  const slash = text.indexOf(PATH_START, start);
  return slash === -1 ? run.end : Math.min(slash, run.end);
}

/** The text with each hidden part replaced, from left to right. */
class HidingText {
  readonly #text: string;
  #shown = "";
  #copiedUpTo = 0;

  constructor(text: string) {
    this.#text = text;
  }

  hide(start: number, end: number): void {
    this.#shown += `${this.#text.slice(this.#copiedUpTo, start)}${HIDDEN}`;
    this.#copiedUpTo = end;
  }

  toString(): string {
    return `${this.#shown}${this.#text.slice(this.#copiedUpTo)}`;
  }
}

/**
 * Hides the user info of the URL whose authority starts at `start`, and gives the index where the
 * next URL of the run may start.
 */
function hideUserInfo(text: string, start: number, run: UrlRun, hiding: HidingText): number {
  const end = authorityEnd(text, start, run);
  const authority = text.slice(start, end);
  const isHost = authority === "" || URL.canParse(`${PARSED_SCHEME}${authority}`);
  const at = isHost ? start + authority.lastIndexOf(USER_INFO_END) : run.lastUserInfoEnd;
  if (at < start) {
    return end;
  }
  hiding.hide(start, at);
  return Math.max(at, end);
}

/** Hides the query that starts at the end of a run, if one does, and gives where it ends. */
function hideQuery(text: string, { end }: UrlRun, hiding: HidingText): number {
  if (text.charAt(end) !== QUERY_START) {
    return end;
  }
  const start = end + QUERY_START.length;
  const queryEnd = endOf(text, start, QUERY_END_RE);
  let shownFrom = queryEnd;
  while (shownFrom > start && TRAILER_RE.test(text.charAt(shownFrom - 1))) {
    shownFrom -= 1;
  }
  if (shownFrom > start) {
    hiding.hide(start, shownFrom);
  }
  return queryEnd;
}

/** `text` with the user info and the query of every URL in it as `***`. Linear in its length. */
export function hideUrlSecrets(text: string): string {
  const hiding = new HidingText(text);
  let found = text.indexOf(SCHEME_SEPARATOR);
  while (found !== -1) {
    const run = runFrom(text, found + SCHEME_SEPARATOR.length);
    while (found !== -1 && found < run.end) {
      const next = hideUserInfo(text, found + SCHEME_SEPARATOR.length, run, hiding);
      found = text.indexOf(SCHEME_SEPARATOR, next);
    }
    // A URL in the query is hidden with it.
    const queryEnd = hideQuery(text, run, hiding);
    found = found === -1 ? -1 : text.indexOf(SCHEME_SEPARATOR, Math.max(found, queryEnd));
  }
  return hiding.toString();
}
