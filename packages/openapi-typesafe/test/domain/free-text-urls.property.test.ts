import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { ERROR_CODES, OpenAPITypesafeError } from "../../src/domain/errors.js";
import { redactUrlSecrets } from "../../src/domain/free-text-urls.js";

/**
 * A seeded property check of the free-text redaction: whatever the secrets hold and however URLs
 * are joined, quoted and nested in a message, no secret of any URL survives. URLs are serialized
 * by the URL standard, as fetch and the loader write them into messages, or spelled as the loader
 * still reads them; their user info and query take every printable ASCII character and some
 * non-ASCII ones. A typed error built from such a text shows no secret in its message, details or
 * cause either.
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
