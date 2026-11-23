import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { ERROR_CODES, OpenAPITypesafeError } from "../../src/domain/errors.js";
import { redactUrlSecrets } from "../../src/domain/free-text-urls.js";
import { hasUrlScheme } from "../../src/domain/location-text.js";
import { missedUrlSecretRanges } from "../../src/domain/url-secret-backstop.js";

/**
 * A seeded property check of the free-text redaction: whatever the secrets hold and however URLs
 * are joined, quoted and nested in a message, no secret of any URL survives. URLs are serialized
 * by the URL standard, as fetch and the loader write them into messages, or spelled as the loader
 * still reads them; their user info and query take every printable ASCII character and some
 * non-ASCII ones. A typed error built from such a text shows no secret in its message, details or
 * cause either. URLs are also written as a user may write them, which the URL standard may not
 * parse at all (`ftp://user:pa/SECRET@h`, `http://tokhttp:SECRET/x@h`); the secrets of such a
 * URL, alone, must not show either.
 */

const SEED = 20_261_123;
const MESSAGES = 4_000;
/** How often a message also goes through a typed error: often enough, and fast. */
const ERROR_EVERY = 8;
const USER_SECRET = "SECRETU";
const QUERY_SECRET = "SECRETQ";
const PRINTABLE = Array.from({ length: 95 }, (_, offset) => String.fromCharCode(32 + offset));
const EXTRA = ["é", "日", "%41", "%2F", "%27", "%"];
const SCHEMES = ["http:", "https:", "HTTP:", "ws:", "ftp:", "s3:", "git+https:", "foo.bar:"];
const HOSTS = ["h", "h.example", "127.0.0.1:8080", "[::1]", "LOCALHOST"];
const PATHS = ["", "/", "/a.yaml", "/it's.yaml", "/a'", "/a(1).yaml", "/x/../y", "/a,b", "/a;b"];
const FRAGMENTS = ["", "#/a", "#/a?b", "#x'y", "#/a,'b'"];
/** What a written user info or query is made of: any character a URL run holds, and URL parts. */
const WRITTEN_CHARACTERS = PRINTABLE.filter((character) => !' "<>'.includes(character));
const WRITTEN_PIECES = [
  ...["http://", "https:", "://", "1http:", "-https:", "yhttp:", "s3://", "file:", "ftp:"],
  ...["%40", "%", "[::1]", "[", ":8080", ":9://", "\\", "//", "/", "@", "?", "#", "é"],
];
const WRITTEN_SLASHES = ["//", "//", "/", "\\", "", "///", "/\\"];
/**
 * What the text holds before the secret when a URL's own user info or query looks like the end of
 * one URL in a list and the start of the next (`?k=a'],['s3://SECRET`): free text can not tell
 * the two apart, so the redaction reads a list (ADR-033).
 */
const LIST_LOOKALIKE = /'[,;)\]}([{]+/;
const URL_SCHEME = /^[a-z][a-z\d+.-]*:/i;
const SPECIAL_SCHEMES: ReadonlySet<string> = new Set([
  "file:",
  "ftp:",
  "http:",
  "https:",
  "ws:",
  "wss:",
]);
const SPECIAL_SLASHES = /^[/\\]*/;
const SLASHES = /^(?:\/\/)?/;
/** How a message joins two URLs: list separators, quotes, brackets or nothing at all. */
const JOINS = [
  "','",
  "';'",
  "'",
  "']",
  "', '",
  " ",
  ",",
  "\n",
  "')",
  "'],['",
  ";",
  "",
  "' '",
  "'}",
];
const WRAPS: readonly (readonly [string, string])[] = [
  ["", ""],
  ["'", "'"],
  ["['", "']"],
  ["servers: ['", "'\n"],
  ['{"a":["', '"]}'],
  ["Failed to load ", ": 404"],
  ["(see '", "')."],
  ["[ '", "' ]"],
];

/** A linear congruential generator, so every run checks the same messages. */
function randomSource(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

function secretText(random: () => number, marker: string): string {
  const pick = (items: readonly string[]) => items[Math.floor(random() * items.length)] ?? "";
  let text = "";
  for (let count = Math.floor(random() * 4); count >= 0; count--) {
    text += pick(random() < 0.8 ? PRINTABLE : EXTRA);
  }
  return `${text}${marker}${pick(PRINTABLE)}`;
}

function serializedUrl(random: () => number): string {
  const pick = (items: readonly string[]) => items[Math.floor(random() * items.length)] ?? "";
  const url = new URL(`${pick(SCHEMES)}//${pick(HOSTS)}${pick(PATHS)}`);
  const secrets = random();
  if (secrets < 0.7) {
    url.username = random() < 0.5 ? "tok" : secretText(random, USER_SECRET);
    url.password = secretText(random, USER_SECRET);
  }
  if (secrets > 0.4) {
    url.search = `k=${secretText(random, QUERY_SECRET)}`;
  }
  return `${spelledUrl(random, url)}${pick(FRAGMENTS)}`;
}

/** The URL serialized, or written as the loader still reads it: other case, slashes, `/./`. */
function spelledUrl(random: () => number, url: URL): string {
  const pick = (items: readonly string[]) => items[Math.floor(random() * items.length)] ?? "";
  const href = url.href.replace(/#.*$/, "");
  if (random() < 0.5) {
    return href;
  }
  const userInfo = url.username || url.password ? `${url.username}:${url.password}@` : "";
  const isReadScheme = url.protocol === "http:" || url.protocol === "https:";
  const slashes = isReadScheme ? pick(["//", "\\\\", "", "/\\"]) : "//";
  const protocol = random() < 0.5 ? url.protocol.toUpperCase() : url.protocol;
  const host = random() < 0.5 ? url.host.toUpperCase() : url.host;
  const path = url.pathname.startsWith("/") ? `/.${url.pathname}` : url.pathname;
  return `${protocol}${slashes}${userInfo}${host}${path}${url.search}`;
}

/** A URL as a user may write it, and the secrets the URL standard reads in it, alone. */
interface WrittenUrl {
  readonly url: string;
  readonly secrets: readonly string[];
}

function writtenText(random: () => number, marker: string): string {
  const pick = (items: readonly string[]) => items[Math.floor(random() * items.length)] ?? "";
  const piece = () => pick(random() < 0.6 ? WRITTEN_CHARACTERS : WRITTEN_PIECES);
  let text = "";
  for (let count = Math.floor(random() * 5); count >= 0; count--) {
    text += piece();
  }
  return `${text}${marker}${random() < 0.5 ? piece() : ""}`;
}

function writtenUrl(random: () => number, index: number): WrittenUrl {
  const pick = (items: readonly string[]) => items[Math.floor(random() * items.length)] ?? "";
  const userMarker = `${USER_SECRET}${index}X`;
  const queryMarker = `${QUERY_SECRET}${index}X`;
  const userInfo = random() < 0.6 ? `${writtenText(random, userMarker)}@` : "";
  const query = random() < 0.6 ? `?${writtenText(random, queryMarker)}` : "";
  const start = `${pick(SCHEMES)}${pick(WRITTEN_SLASHES)}`;
  const url = `${start}${userInfo}${pick(HOSTS)}${pick(PATHS)}${query}${pick(FRAGMENTS)}`;
  return { url, secrets: secretsOf(url, [userMarker, queryMarker]) };
}

/**
 * The secret parts of a URL that the URL standard does not parse, as the loader reads it
 * (url-secrets.ts): everything from the authority to the last `@` before the query or the
 * fragment, and the query.
 */
function unparsedSecretParts(url: string): string {
  const scheme = URL_SCHEME.exec(url)?.[0] ?? "";
  const isSpecial = SPECIAL_SCHEMES.has(scheme.toLowerCase());
  const slashes = (isSpecial ? SPECIAL_SLASHES : SLASHES).exec(url.slice(scheme.length))?.[0];
  const authority = url.slice(scheme.length + (slashes ?? "").length);
  const queryOrFragment = authority.search(/[?#]/);
  const authorityEnd = queryOrFragment === -1 ? authority.length : queryOrFragment;
  const userInfo = authority.slice(0, Math.max(authority.lastIndexOf("@", authorityEnd), 0));
  const query = authority.startsWith("?", authorityEnd) ? authority.slice(authorityEnd) : "";
  return `${userInfo} ${query.split("#")[0]}`;
}

/**
 * The markers that are secrets of the URL, alone: what the URL standard reads as its user info or
 * query, or what the loader hides of a URL that does not parse.
 */
function secretsOf(url: string, markers: readonly string[]): string[] {
  if (!hasUrlScheme(url)) {
    return [];
  }
  const parsed = URL.parse(url);
  const secretParts =
    parsed === null
      ? unparsedSecretParts(url)
      : `${parsed.username}:${parsed.password}${parsed.search}`;
  return markers.filter((marker) => {
    const before = url.slice(0, url.indexOf(marker));
    return secretParts.includes(marker) && !LIST_LOOKALIKE.test(before);
  });
}

function writtenMessageOf(random: () => number): WrittenUrl {
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)] as T;
  const urls = Array.from({ length: 1 + Math.floor(random() * 3) }, (_, index) =>
    writtenUrl(random, index),
  );
  const [before, after] = pick(WRAPS);
  const joined = urls.map((url) => url.url).reduce((text, url) => `${text}${pick(JOINS)}${url}`);
  return { url: `${before}${joined}${after}`, secrets: urls.flatMap((url) => url.secrets) };
}

function messageOf(random: () => number): string {
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)] as T;
  const urls = Array.from({ length: 1 + Math.floor(random() * 3) }, () => serializedUrl(random));
  const [before, after] = pick(WRAPS);
  return `${before}${urls.reduce((joined, url) => `${joined}${pick(JOINS)}${url}`)}${after}`;
}

describe("redactUrlSecrets (property)", () => {
  it("redactUrlSecrets of joined, quoted and nested URLs never shows a secret", () => {
    const random = randomSource(SEED);
    const leaks: string[] = [];

    for (let count = 0; count < MESSAGES; count++) {
      const message = messageOf(random);
      const shown = redactUrlSecrets(message);
      if (shown.includes(USER_SECRET) || shown.includes(QUERY_SECRET)) {
        leaks.push(`${JSON.stringify(message)} -> ${JSON.stringify(shown)}`);
      }
    }

    expect(leaks).toEqual([]);
  });

  it("redactUrlSecrets of written URLs never shows what the URL standard reads as a secret", () => {
    const random = randomSource(SEED + 2);
    const leaks: string[] = [];

    for (let count = 0; count < MESSAGES; count++) {
      const message = writtenMessageOf(random);
      const shown = redactUrlSecrets(message.url);
      if (message.secrets.some((secret) => shown.includes(secret))) {
        leaks.push(`${JSON.stringify(message.url)} -> ${JSON.stringify(shown)}`);
      }
    }

    expect(leaks).toEqual([]);
  });

  it("the backstop finds nothing more in what redactUrlSecrets shows", () => {
    const random = randomSource(SEED + 3);
    const missed: string[] = [];

    for (let count = 0; count < MESSAGES; count++) {
      const message = count % 2 === 0 ? messageOf(random) : writtenMessageOf(random).url;
      const shown = redactUrlSecrets(message);
      if (missedUrlSecretRanges(shown).length > 0) {
        missed.push(`${JSON.stringify(message)} -> ${JSON.stringify(shown)}`);
      }
    }

    expect(missed).toEqual([]);
  });

  it("a typed error with such texts in its message, details and cause never shows a secret", () => {
    const random = randomSource(SEED + 1);
    const leaks: string[] = [];

    for (let count = 0; count < MESSAGES / ERROR_EVERY; count++) {
      const message = messageOf(random);
      const details = { text: message, nested: { list: [message] } };
      const cause = new Error(message);
      const error = new OpenAPITypesafeError({
        code: ERROR_CODES.SCHEMA_PARSE_FAILED,
        message,
        details,
        cause,
      });
      const shown = `${error.message} ${JSON.stringify(error.details)} ${inspect(error, { depth: 12 })}`;
      if (shown.includes(USER_SECRET) || shown.includes(QUERY_SECRET)) {
        leaks.push(JSON.stringify(message));
      }
    }

    expect(leaks).toEqual([]);
  });
});
