import { urlSchemeOf } from "./location-text.js";
import {
  AUTHORITY_END,
  AUTHORITY_START,
  FRAGMENT_START,
  HIDDEN,
  QUERY_OR_FRAGMENT,
  QUERY_START,
  SPECIAL_AUTHORITY_END,
  SPECIAL_SCHEMES,
  USER_INFO_END,
} from "./url-syntax.js";

/**
 * URLs can reach a message: the CLI input, a `$ref`, a redirect. Messages end up in CI job logs, so
 * the parts of a URL that carry secrets are hidden in every one (audit B2, F12): the user info
 * (`https://user:token@host/…`), which fetch refuses anyway, and the query, which holds API keys
 * and signatures (`?api_key=…`, `?X-Amz-Signature=…`). Which query parameters are secret cannot be
 * told by their names, so the whole query is hidden; the path and the fragment (a JSON pointer)
 * stay, so the message still names the document and the place in it.
 *
 * A URL is found by the rule the loader reads every location with (`hasUrlScheme`), not by a
 * search for `://`: the loader fetches `http:host/api.yaml` and `http:\\host\api.yaml` too, and
 * the first `://` of such a URL may be in its query (`http:host/x?key=…&next=http://h`). This
 * module hides the secrets of one location; free-text-urls.ts finds the URLs in free text.
 */

const LEADING_SLASHES = /^[/\\]*/;

/**
 * One letter, a colon and two slashes or backslashes (`c://tok@h/x`, `c:\\tok@h`). The loader
 * reads such a location as a path, as one letter may be a drive; but a drive has one slash after
 * its colon. Free text reads it as a bare `:/` whose authority does not parse, so this rule reads
 * it the same way: a URL whose user info runs to the last `@` before the query.
 */
const ONE_LETTER_AUTHORITY = /^[a-z]:(?=[/\\]{2})/i;

/** The scheme of a location that may hold URL secrets, by the loader's rule or one letter. */
function secretSchemeOf(location: string): string | undefined {
  return urlSchemeOf(location) ?? ONE_LETTER_AUTHORITY.exec(location)?.[0];
}

/** A URL as written, split where its authority starts: `http:\\` and `h\x.yaml?key=…`. */
interface WrittenUrl {
  readonly head: string;
  readonly rest: string;
  readonly isSpecial: boolean;
}

/** The URL split after its scheme and the slashes that the URL standard reads before a host. */
function splitAtAuthority(url: string): WrittenUrl {
  const scheme = secretSchemeOf(url) ?? "";
  const isSpecial = SPECIAL_SCHEMES.has(scheme);
  const afterScheme = url.slice(scheme.length);
  const otherSlashes = afterScheme.startsWith(AUTHORITY_START) ? AUTHORITY_START : "";
  // A bare `:/` in free text reads its authority after all the slashes, as a special scheme does.
  const isBare = ONE_LETTER_AUTHORITY.test(url);
  const allSlashes = LEADING_SLASHES.exec(afterScheme)?.[0] ?? "";
  const slashes = isSpecial || isBare ? allSlashes : otherSlashes;
  const headLength = scheme.length + slashes.length;
  return { head: url.slice(0, headLength), rest: url.slice(headLength), isSpecial };
}

/**
 * Where the user info of the authority ends, the index of its last `@`, or -1. A URL that parses
 * has user info only when the parser found some, up to where the URL standard ends its authority.
 * Without a parse there is no telling where the authority ends, so everything to the last `@`
 * before the query counts as user info.
 */
function userInfoEnd(written: WrittenUrl, parsed: URL | null): number {
  if (parsed !== null && parsed.username === "" && parsed.password === "") {
    return -1;
  }
  const parsedEnd = written.isSpecial ? SPECIAL_AUTHORITY_END : AUTHORITY_END;
  const authorityEnd = written.rest.search(parsed === null ? QUERY_OR_FRAGMENT : parsedEnd);
  const authority = authorityEnd === -1 ? written.rest : written.rest.slice(0, authorityEnd);
  return authority.lastIndexOf(USER_INFO_END);
}

/** The part after the authority start with its query hidden: `h/x.yaml?***#/a`. */
function withoutQuery(rest: string): string {
  const fragmentStart = rest.indexOf(FRAGMENT_START);
  const beforeFragment = fragmentStart === -1 ? rest : rest.slice(0, fragmentStart);
  const queryStart = beforeFragment.indexOf(QUERY_START);
  if (queryStart === -1) {
    return rest;
  }
  const fragment = fragmentStart === -1 ? "" : rest.slice(fragmentStart);
  return `${rest.slice(0, queryStart + 1)}${HIDDEN}${fragment}`;
}

/** A URL as written with its user info and its query replaced by `***`. */
function redactWrittenUrl(url: string, parsed: URL | null): string {
  const written = splitAtAuthority(url);
  const end = userInfoEnd(written, parsed);
  const shown = end === -1 ? written.rest : `${HIDDEN}${written.rest.slice(end)}`;
  return `${written.head}${withoutQuery(shown)}`;
}

/** One URL as written, read as the URL parser reads it when it parses, else as unparsed text. */
function redactUrlText(url: string): string {
  const parsed = ONE_LETTER_AUTHORITY.test(url) ? null : URL.parse(url);
  return redactWrittenUrl(url, parsed);
}

/**
 * Text that is one location, a URL as a `$ref` wrote it or a path, with what may be secret
 * hidden. Unlike `redactUrlSecrets` it hides the query also after a space or a quote, which end a
 * URL in a message but which Redocly keeps in a `$ref` URL as written
 * (`http://host/my pet.yaml?key=…`). A location is a URL by the rule the loader reads it with
 * (`hasUrlScheme`), so `http:host/x?key=…` is one, and so is one letter before two slashes
 * (`ONE_LETTER_AUTHORITY`); any other text is a path and stays as it is.
 */
export function redactLocationSecrets(location: string): string {
  return secretSchemeOf(location) === undefined ? location : redactUrlText(location);
}

/**
 * A location written as a URL that does not parse (`http://user:a/b@host/x`), with what may be
 * secret hidden: everything from the start of its authority to the last `@` before the query
 * counts as user info, and the query is hidden as in `redactUrlSecrets`. Text that is no URL by
 * the loader's rule stays as it is.
 */
export function redactUnparsedUrl(text: string): string {
  return secretSchemeOf(text) === undefined ? text : redactWrittenUrl(text, null);
}
