import { describe, expect, it } from "vitest";
import { redactUrlSecrets } from "../../src/domain/free-text-urls.js";
import { URL_TRAILER } from "../../src/domain/url-patterns.js";
import { redactLocationSecrets } from "../../src/domain/url-secrets.js";

/**
 * A seeded property check that the free-text redaction hides no more than the secrets in real
 * text: a URL that the URL standard reads with no user info and no query, and a drive or POSIX
 * path, show as they are, however many `@` their paths hold (`https://unpkg.com/@s/p@1.0.0/x`,
 * `C:\Users\me\node_modules\@s\x`). And on one URL, free text and the one-location rule
 * (`redactLocationSecrets`) agree, so the two rules can not part again. The paths hold no second
 * URL start (`/a:/b`, `/xhttp:`), which free text reads as a URL of its own.
 */

const SEED = 20_261_124;
const MESSAGES = 4_000;
const SCHEMES = ["http:", "https:", "HTTPS:", "ws:", "ftp:", "file:", "s3:", "git+https:", "x.y:"];
/** One letter before `//` is no drive; both rules read it as a URL whose authority may hide more. */
const ONE_LETTER_SCHEMES = ["c:", "Z:"];
const HOSTS = ["h", "unpkg.com", "127.0.0.1:8080", "[::1]", "LOCALHOST", "a-b.example"];
const SEGMENTS = [
  ...["@scope", "pkg@1.0.0", "@v2", "x@y", "@", "@@", "a:b", "a:", ":8080", "~1users", "%40"],
  ...["it's", "a,b", "(1)", "a;b", "a.yaml", "node_modules", "@types", "v1.2.3", "é", "-", "_"],
];
const FRAGMENTS = ["", "#/a", "#/a@b", "#/a?b", "#/components/schemas/User@v2"];
const USER_INFO_CHARACTERS = ["a", "b", ":", "@", "/", "%", "'", ",", "é", "?", "#", "\\", "1"];
const QUERIES = ["k=1", "k=a@b", "a=1&next=x", "x", "@", "k='v'"];
const DRIVES = ["C:", "D:", "c:", "Z:"];
// `\\` is a backslash as JSON and quoted YAML escape it.
const PATH_SEPARATORS = ["\\", "/", "\\\\"];
const PATH_WRAPS: readonly (readonly [string, string])[] = [
  ["", ""],
  ["Cannot read ", ""],
  ["ENOENT: no such file or directory, open '", "'"],
  ["    at Object.<anonymous> (", ":12:5)"],
  ["    at load (file:///", ":1:2)"],
  ["Failed to load ", ": 404"],
];
/** Another URL start in the text: free text reads one there, the location rule does not. */
const URL_MARK = /:[/\\]|(?:https?|file):/gi;

/** A linear congruential generator, so every run checks the same texts. */
function randomSource(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

function picker(random: () => number): <T>(items: readonly T[]) => T {
  return <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
}

function pathOf(random: () => number, separator: string): string {
  const pick = picker(random);
  let path = "";
  for (let count = Math.floor(random() * 5); count >= 0; count--) {
    path += `${separator}${pick(SEGMENTS)}`;
  }
  return path;
}

function userInfoText(random: () => number): string {
  const pick = picker(random);
  let text = "";
  for (let count = Math.floor(random() * 4); count >= 0; count--) {
    text += pick(USER_INFO_CHARACTERS);
  }
  return text;
}

/** A URL as the URL standard writes it, maybe with user info or a query, or `undefined`. */
function serializedUrl(random: () => number, schemes: readonly string[]): string | undefined {
  const pick = picker(random);
  const url = URL.parse(`${pick(schemes)}//${pick(HOSTS)}${pathOf(random, "/")}`);
  if (url === null) {
    return undefined;
  }
  if (random() < 0.3 && url.protocol !== "file:") {
    url.username = userInfoText(random);
    url.password = random() < 0.5 ? userInfoText(random) : "";
  }
  if (random() < 0.3) {
    url.search = pick(QUERIES);
  }
  return `${url.href.replace(/#.*$/, "")}${pick(FRAGMENTS)}`;
}

/** Whether free text reads the URL as one URL that it ends where the URL ends. */
function isOneUrl(url: string): boolean {
  const marks = url.match(URL_MARK) ?? [];
  return marks.length === 1 && !URL_TRAILER.includesAt(url, url.length - 1);
}

/** A drive or POSIX path in a message: `C:\Users\me\node_modules\@scope\x.yaml`. */
function pathMessage(random: () => number): string {
  const pick = picker(random);
  const separator = pick(PATH_SEPARATORS);
  const path = random() < 0.7 ? `${pick(DRIVES)}${pathOf(random, separator)}` : pathOf(random, "/");
  const [before, after] = pick(PATH_WRAPS);
  return `${before}${path}${after}`;
}

describe("redactUrlSecrets (property)", () => {
  it("a URL with no user info and no query, and a drive or POSIX path, show as they are", () => {
    const random = randomSource(SEED);
    const changed: string[] = [];

    for (let count = 0; count < MESSAGES; count++) {
      const url = serializedUrl(random, SCHEMES);
      const parsed = url === undefined ? null : URL.parse(url);
      const hasSecret = parsed === null || parsed.username + parsed.password + parsed.search !== "";
      const text = url === undefined || hasSecret || !isOneUrl(url) ? pathMessage(random) : url;
      if (redactUrlSecrets(text) !== text) {
        changed.push(text);
      }
    }

    expect(changed).toEqual([]);
  });

  it("free text and the location rule hide the same in one URL", () => {
    const random = randomSource(SEED + 1);
    const parted: string[] = [];

    for (let count = 0; count < MESSAGES; count++) {
      const url = serializedUrl(random, [...SCHEMES, ...ONE_LETTER_SCHEMES]);
      if (
        url !== undefined &&
        isOneUrl(url) &&
        redactUrlSecrets(url) !== redactLocationSecrets(url)
      ) {
        parted.push(url);
      }
    }

    expect(parted).toEqual([]);
  });
});
