import { describe, expect, it } from "vitest";
import { hasWildcard, matchWildcard, type WildcardMatch } from "../../src/domain/make-wildcards.js";
import { seededRandom } from "../support/seeded-random.js";

/**
 * The wildcard matcher of make-wildcards.ts used to build a regular expression for each name.
 * These tests keep that builder as the oracle and want the same match on seeded names and
 * patterns, where the regular expression is valid (a reversed range such as `[z-a]` threw).
 * The class forms that glob implementations read differently are unknown to both.
 */
const SPECIAL_RE = /[.*+?^${}()|[\]\\/]/g;
const literal = (char: string): string => char.replace(SPECIAL_RE, "\\$&");

/** Thrown for a class form the matcher leaves unknown on purpose (`UNMODELLED_IN_CLASS`). */
class UnmodelledForm extends Error {}

function oracleClass(pattern: string, start: number): { source: string; next: number } | undefined {
  let index = start + 1;
  const isNegated = pattern[index] === "!" || pattern[index] === "^";
  index += isNegated ? 1 : 0;
  if (pattern[index] === "]") {
    throw new UnmodelledForm();
  }
  const members: string[] = [];
  for (; index < pattern.length && pattern[index] !== "]"; index++) {
    const char = pattern[index] as string;
    if (char === "/") {
      return undefined;
    }
    if (char === "\\" || char === "[") {
      throw new UnmodelledForm();
    }
    members.push(char === "-" ? "-" : literal(char));
  }
  if (index >= pattern.length) {
    if (/[*?[]/.test(pattern.slice(0, start) + pattern.slice(start + 1))) {
      throw new UnmodelledForm();
    }
    return undefined;
  }
  return { source: `[${isNegated ? "^/" : ""}${members.join("")}]`, next: index + 1 };
}

function oraclePiece(pattern: string, index: number): { source: string; next: number } {
  const char = pattern[index] as string;
  const hidden = index === 0 || pattern[index - 1] === "/" ? "(?!\\.)" : "";
  if (char === "\\" && index + 1 < pattern.length) {
    return { source: literal(pattern[index + 1] as string), next: index + 2 };
  }
  if (char === "*" || char === "?") {
    return { source: `${hidden}${char === "*" ? "[^/]*" : "[^/]"}`, next: index + 1 };
  }
  const found = char === "[" ? oracleClass(pattern, index) : undefined;
  return found === undefined
    ? { source: literal(char), next: index + 1 }
    : { source: `${hidden}${found.source}`, next: found.next };
}

function oraclePattern(pattern: string, flags: string): RegExp {
  const parts: string[] = [];
  for (let index = 0; index < pattern.length; ) {
    const { source, next } = oraclePiece(pattern, index);
    parts.push(source);
    index = next;
  }
  return new RegExp(`^${parts.join("")}$`, flags);
}

const bytesOf = (text: string): string => String.fromCharCode(...new TextEncoder().encode(text));

/** What the old matcher gave for one name in the folder, or undefined when its pattern threw. */
function oracleMatch(pattern: string, name: string): WildcardMatch | undefined {
  try {
    const byByte = oraclePattern(bytesOf(pattern), "").test(bytesOf(name));
    const byCharacter = oraclePattern(pattern, "u").test(name);
    if (byByte !== byCharacter) {
      return { kind: "unknown" };
    }
    return { kind: "paths", paths: [byByte ? name : pattern] };
  } catch (error) {
    if (error instanceof UnmodelledForm) {
      return { kind: "unknown" };
    }
    // A reversed range is a syntax error of the old regular expression: nothing to compare.
    return undefined;
  }
}

const ALPHABET = ["a", "b", ".", "*", "?", "[", "]", "!", "^", "-", "\\", "é", "😀", "z"];
/** Names from fewer characters, so that many of them match. */
const NAME_ALPHABET = ["a", "b", ".", "é", "😀", "-"];
const CASES = 20_000;
const MAX_LENGTH = 7;
/** Enough compared cases and real matches that the comparison means something. */
const MIN_COMPARED = 5000;
const MIN_MATCHED = 200;

function seededText(random: () => number, alphabet: readonly string[]): string {
  const length = Math.floor(random() * MAX_LENGTH);
  return Array.from({ length }, () => alphabet[Math.floor(random() * alphabet.length)]).join("");
}

describe("matchWildcard against the regular expressions it replaced", () => {
  // A stop for a hung run only: it takes 1 to 2 s on an idle machine and 5 to 10 s, past vitest's
  // default of 5 s, at a load of 30 to 45 on ten cores (2026-12-05).
  it("matchWildcard gives the old match on seeded names and patterns", { timeout: 60_000 }, () => {
    const random = seededRandom(19);
    const differences: string[] = [];
    let compared = 0;
    let matched = 0;
    for (let count = 0; count < CASES; count++) {
      const pattern = seededText(random, ALPHABET);
      const name = seededText(random, NAME_ALPHABET) || "a";
      const expected = hasWildcard(pattern) ? oracleMatch(pattern, name) : undefined;
      const entries = { files: [name], folders: [], others: [] };
      const found = expected && matchWildcard(pattern, () => entries);
      compared += expected === undefined ? 0 : 1;
      matched +=
        JSON.stringify(expected?.kind === "paths" && expected.paths) === `["${name}"]` ? 1 : 0;
      if (JSON.stringify(found) !== JSON.stringify(expected)) {
        differences.push(`${pattern} ${name}`);
      }
    }

    expect(differences).toEqual([]);
    expect(compared).toBeGreaterThan(MIN_COMPARED);
    expect(matched).toBeGreaterThan(MIN_MATCHED);
  });

  it.each([
    ["*a*a*a*a*a*b", `${"a".repeat(200)}`, false],
    ["*a*a*a*a*a*b", `${"a".repeat(200)}b`, true],
    ["?*?*?*?*?*c", `${"x".repeat(200)}`, false],
  ])("matchWildcard matches %s on a long name as the old pattern did", (pattern, name, isMatch) => {
    const entries = { files: [name], folders: [], others: [] };

    expect(matchWildcard(pattern, () => entries)).toEqual({
      kind: "paths",
      paths: [isMatch ? name : pattern],
    });
  });

  it("matchWildcard matches nothing for a reversed range", () => {
    const entries = { files: ["m.mk"], folders: [], others: [] };

    expect(matchWildcard("[z-a].mk", () => entries)).toEqual({
      kind: "paths",
      paths: ["[z-a].mk"],
    });
  });
});
