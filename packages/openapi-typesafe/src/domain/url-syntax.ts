/**
 * The parts of URL syntax, as the URL standard defines them, that the location rule
 * (location-text.ts) and every redaction of URL secrets read alike (url-secrets.ts for one
 * location, free-text-urls.ts and url-secret-backstop.ts for free text).
 */

/** Schemes whose authority the URL standard reads after any run of `/` and `\` (`http:\\h`). */
export const SPECIAL_SCHEMES: ReadonlySet<string> = new Set([
  "file:",
  "ftp:",
  "http:",
  "https:",
  "ws:",
  "wss:",
]);

export const AUTHORITY_START = "//";
/**
 * The special scheme whose host the URL standard reads only after exactly two slashes or
 * backslashes (`file:///path` has an empty host); with fewer it has no host at all.
 */
export const FILE_SCHEME = "file:";
export const USER_INFO_END = "@";
export const QUERY_START = "?";
export const FRAGMENT_START = "#";

/** Where the URL standard ends the authority of a URL that parses, by the kind of its scheme. */
export const SPECIAL_AUTHORITY_END = /[/\\?#]/;
export const AUTHORITY_END = /[/?#]/;
/** Where an authority that does not parse ends: everything to the query counts. */
export const QUERY_OR_FRAGMENT = /[?#]/;

/** What a hidden part of a URL shows. */
export const HIDDEN = "***";

/**
 * The rules below read a part of free text as plain text. The free-text scans call them through
 * `ScannedText.holds`, which counts the part, so they never get the text itself (ADR-033).
 */

/**
 * Whether a URL with `scheme` (with its colon) and `authority` parses. A bare `:/` has no
 * scheme, so it never parses: the URL standard needs one.
 */
export function isParsedAuthority(scheme: string, authority: string): boolean {
  return URL.canParse(`${scheme}${AUTHORITY_START}${authority}`);
}
