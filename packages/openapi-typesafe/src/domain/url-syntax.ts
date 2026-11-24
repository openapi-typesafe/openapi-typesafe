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

/**
 * What free text puts after a URL, not the URL: punctuation that closes a sentence, a bracket or
 * a quote, and the opening of the next item of a list (`'],['`).
 */
export const URL_TRAILERS: ReadonlySet<string> = new Set([
  ...[".", ",", ":", ";", "!", "?", "'"],
  ...[")", "]", "}", "(", "[", "{"],
]);

/** What a hidden part of a URL shows. */
export const HIDDEN = "***";

const SCHEME_CHARACTER = /[a-z\d+.-]/i;
const DRIVE_LETTER = /[a-z]/i;
/** After a drive's colon: an escaped backslash (`\\` in JSON) or one separator, then no other. */
const DRIVE_SEPARATOR = /(?:\\\\|[/\\])(?![/\\])/y;

/**
 * Whether the `:` at `colon` is the colon of a Windows drive (`C:\Users`, `C:/Users`, also in
 * `file:///C:/x`, and `C:\\Users` as JSON and quoted YAML escape it): a single letter before it,
 * and one slash or backslash, or an escaped backslash, after it that is not followed by another.
 * A drive path names no authority, so it is never a URL start or user info.
 */
export function isDriveColon(text: string, colon: number): boolean {
  if (!DRIVE_LETTER.test(text.charAt(colon - 1)) || SCHEME_CHARACTER.test(text.charAt(colon - 2))) {
    return false;
  }
  DRIVE_SEPARATOR.lastIndex = colon + 1;
  return DRIVE_SEPARATOR.test(text);
}
