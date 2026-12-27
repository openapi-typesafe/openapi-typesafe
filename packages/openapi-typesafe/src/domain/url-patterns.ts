import { READ_SCHEMES } from "./location-text.js";
import { CharacterClass } from "./scanned-text.js";
import {
  AUTHORITY_END,
  FILE_SCHEME,
  QUERY_OR_FRAGMENT,
  SPECIAL_AUTHORITY_END,
  SPECIAL_SCHEMES,
} from "./url-syntax.js";

/**
 * Every pattern that the free-text scans of URL secrets search their text with
 * (`ScannedText.find` and `isAt`), and every set of characters they search for
 * (`ScannedText.indexOfAny` and `isAnyAt`), which reads exactly up to the character it finds.
 * A test checks that each pattern has the `g` or `y` flag, and that an unbounded quantifier
 * (`*`, `+`, `{n,}`) stands only in a global pattern, outside any group or lookaround, alone in
 * its alternative, on the very class that a lookbehind at the start of that alternative refuses
 * (`(?<![a-z])[a-z]+`). So a try of a pattern reads a fixed number of characters, but for such
 * a run, which a try can enter only at its start: a search reads each character a fixed number
 * of times, and its count is honest (ADR-033). Any other long run, as "up to the next space",
 * is a search for its end instead.
 */

/**
 * Where a URL may start: a scheme at the start of a run of scheme characters, so a scheme is
 * never read from the middle of a word, or a `:` with a slash or backslash after it that no such
 * scheme starts (`1http://h`, `a://h`, `node:/x`), unless it is a drive (`C:\dir`).
 */
export const URL_STARTS = /(?<![a-z\d+.-])[a-z][a-z\d+.-]+:|:[/\\]/gi;
/** A special scheme with its colon (`HTTP:`), at a place: the colon ends it. */
export const SPECIAL_SCHEME = new RegExp(`(?:${[...SPECIAL_SCHEMES].join("|")})`, "iy");
/** A scheme the loader reads without `//` (`http:`), at a place: the colon ends it. */
export const READ_SCHEME = new RegExp(`(?:${[...READ_SCHEMES].join("|")})`, "iy");
/** The scheme `file:`, in any case, at a place. */
export const FILE_SCHEME_START = new RegExp(FILE_SCHEME, "iy");
/** One character of a scheme (`[a-z\d+.-]`), at a place. */
export const SCHEME_CHARACTER = new CharacterClass(/[a-z\d+.-]/gi);
/** The first character of a scheme, a letter: the scheme of `1http:` is `http:`. */
export const SCHEME_START = new CharacterClass(/[a-z]/gi);
/** The letter of a Windows drive (`C:`). */
export const DRIVE_LETTER = new CharacterClass(/[a-z]/gi);
/** After a drive's colon: an escaped backslash (`\\` in JSON) or one separator, then no other. */
export const DRIVE_SEPARATOR = /(?:\\\\|[/\\])(?![/\\])/y;
/** A slash or backslash at a place: after a colon it may start an authority. */
export const AUTHORITY_SLASH = new CharacterClass(/[/\\]/g);
/**
 * What free text puts after a URL, not the URL: punctuation that closes a sentence, a bracket or
 * a quote, and the opening of the next item of a list (`'],['`).
 */
export const URL_TRAILER = new CharacterClass(/[.,:;!?')\]}([{]/g);

/**
 * What ends a run of URL characters: whitespace, a double quote or an angle bracket, which a
 * serialized URL percent-encodes.
 */
export const RUN_ENDS = new CharacterClass(/[\s"<>]/g);
/** The end of a run of slashes and backslashes. */
export const SLASH_RUN_ENDS = new CharacterClass(/[^/\\]/g);
/**
 * A scheme the loader reads without `//`, wherever it stands: text glued to a URL (`yhttp:h/x`,
 * `1http:h`, `%40http:h`) must not hide it, and reading too much only hides more. The other
 * special schemes start a URL glued to text too (`LNws://u:p@h`, which the scheme of the whole
 * word, `lnws:`, reads as a path), when a slash follows: `news:a@b` names no host. A scheme the
 * loader reads at the start of a run is a start of `URL_STARTS` already, so it is left out here.
 */
export const READ_SCHEME_STARTS = /(?<=[a-z\d+.-])(?:https?|file):|(?:wss?|ftp):(?=[/\\])/gi;
/** A `:/` or `:\`, after which an authority may start. */
export const AUTHORITY_MARKS = /:[/\\]/g;
/** What ends a part of the text where a user info may be: whitespace, `?` or `#`. */
export const USER_INFO_PART_ENDS = new CharacterClass(/[\s"<>?#]/g);
/**
 * The URL marks after which the query rule of the backstop reads a `?`: a `:/`, a `:\`, or a
 * scheme the loader reads.
 */
export const QUERY_MARKS = /:[/\\]|(?:https?|file):/gi;
/** Where the URL standard ends the authority of a URL that parses, by the kind of its scheme. */
export const AUTHORITY_ENDS = new CharacterClass(new RegExp(AUTHORITY_END.source, "g"));
export const SPECIAL_AUTHORITY_ENDS = new CharacterClass(
  new RegExp(SPECIAL_AUTHORITY_END.source, "g"),
);
/** Where an authority that does not parse ends: everything to the query counts. */
export const QUERY_OR_FRAGMENTS = new CharacterClass(new RegExp(QUERY_OR_FRAGMENT.source, "g"));
export const USER_INFO_ENDS = new CharacterClass(/@/g);
export const QUERY_STARTS = new CharacterClass(/\?/g);
export const FRAGMENT_STARTS = new CharacterClass(/#/g);
