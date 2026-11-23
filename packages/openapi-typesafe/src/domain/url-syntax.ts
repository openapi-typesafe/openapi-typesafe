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
