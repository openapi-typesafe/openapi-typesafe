import path from "node:path";
import { describe, expect, it } from "vitest";
import { CharacterClass } from "../../src/domain/scanned-text.js";
import * as patterns from "../../src/domain/url-patterns.js";
import * as syntax from "../../src/domain/url-syntax.js";
import { DOMAIN_DIRECTORY, domainFile, domainProgram } from "./guard-program.js";
import { areDisjoint, shapeViolations } from "./pattern-shape.js";
import { READING_MODULES } from "./reading-guard.js";
import { RECHECK_TEST_TIMEOUT_MS, regexLiteralsOf, regexVerdict } from "./regex-complexity.js";
import { patternModuleClasses } from "./rule-module-guard.js";

/**
 * The patterns that the free-text scans search with read a fixed number of characters from each
 * place, so the count of `ScannedText` is what the engine reads (ADR-033).
 */

const PATTERN_MODULE = "url-patterns.ts";
const RULE_MODULE = "url-syntax.ts";

const PATTERNS = Object.entries(patterns).filter(
  (entry): entry is [string, RegExp] => entry[1] instanceof RegExp,
);
const CLASSES = Object.entries(patterns).filter(
  (entry): entry is [string, CharacterClass] => entry[1] instanceof CharacterClass,
);
/** Every pattern of the modules that the scans read, with where it is written. */
const CHECKED_PATTERNS: readonly (readonly [string, RegExp])[] = [
  ...PATTERNS,
  ...Object.entries(syntax).filter(
    (entry): entry is [string, RegExp] => entry[1] instanceof RegExp,
  ),
  ...[PATTERN_MODULE, RULE_MODULE, ...READING_MODULES].flatMap((module) =>
    regexLiteralsOf(path.join(DOMAIN_DIRECTORY, module)).map(
      (literal) => [`${module} ${literal}`, literal] as const,
    ),
  ),
];

describe("url-patterns", () => {
  it("url-patterns holds only patterns and sets of characters", () => {
    const others = Object.entries(patterns).filter(
      ([, value]) => !(value instanceof RegExp || value instanceof CharacterClass),
    );

    expect(others).toEqual([]);
  });

  it.each(PATTERNS)("%s is a plain RegExp, no subclass", (_name, pattern) => {
    expect(Object.getPrototypeOf(pattern)).toBe(RegExp.prototype);
  });

  it.each(CLASSES)("%s is a plain CharacterClass, no subclass", (_name, characters) => {
    expect(Object.getPrototypeOf(characters)).toBe(CharacterClass.prototype);
  });

  it("url-patterns declares no class, so no pattern reads around the count", () => {
    const program = domainProgram([PATTERN_MODULE], new Map());

    expect(patternModuleClasses(domainFile(program, PATTERN_MODULE))).toEqual([]);
  });

  it.each(PATTERNS)("%s is a pattern that keeps its place, g or y", (_name, pattern) => {
    expect(pattern.global || pattern.sticky).toBe(true);
  });

  it.each(PATTERNS)("%s has the shape whose reads the count holds", (_name, pattern) => {
    expect(shapeViolations(pattern)).toEqual([]);
  });

  it.each(CHECKED_PATTERNS)(
    "%s takes linear time on its worst input, by recheck",
    (_name, pattern) => {
      expect(regexVerdict(pattern)).toBe("safe");
    },
    RECHECK_TEST_TIMEOUT_MS,
  );

  it(
    "regexVerdict of a bounded choice that blows up is not safe",
    () => {
      expect(regexVerdict(/(?:a|a){0,22}b/g)).not.toBe("safe");
    },
    RECHECK_TEST_TIMEOUT_MS,
  );

  // Many optional letters before as many letters: a scan that tries it at each place of a long
  // word backtracks through all their splits, though at the start of its input it does not.
  it(
    "regexVerdict of a sticky pattern that blows up away from the start is not safe",
    () => {
      const optionalThenLetters = `${"[a-z]?".repeat(24)}${"[a-z]".repeat(24)}:`;

      const verdict = regexVerdict(new RegExp(optionalThenLetters, "y"));

      expect(verdict).toContain("/g ");
    },
    RECHECK_TEST_TIMEOUT_MS,
  );
});

describe("shapeViolations", () => {
  it.each([
    [/a(?=[^\s"<>]*)/g, ['an unguarded run: [^\\s"<>]*']],
    [/[^?#]*?@/y, ["an unguarded run: [^?#]*?"]],
    [/(?<![a-z])[a-z]+:/y, ["an unguarded run: [a-z]+"]],
    [/(?<![a-z])[a-z]+:/gy, ["an unguarded run: [a-z]+"]],
    [/(?<![a-z])[a-z]+:/i, ["an unguarded run: [a-z]+"]],
    [/(?<![a-z\d])[a-z]+/g, ["an unguarded run: [a-z]+"]],
    [/(?:ab)+|a{2,}/g, ["a quantified group: (?:ab)+", "an unguarded run: a{2,}"]],
    [/(?<![a-z])[a-z]+:|:(?<![b])[b]*/g, ["an unguarded run: [b]*"]],
    [/(?<![a])[a]+[a]+/g, ["an unguarded run: [a]+", "an unguarded run: [a]+"]],
    [/(?<![a-z])[a-z]+[a-z:]/g, ["an unguarded run: [a-z]+"]],
    [/(?<![a-z])[a-z]+::/g, ["an unguarded run: [a-z]+"]],
    [/(?<![^\s"<>])[^\s"<>]+(?<=^[\s\S]{1,3})/g, ['an unguarded run: [^\\s"<>]+']],
    [/:(?!(?:[^\s]|[^\s]){0,12}\0)[/\\]/g, ["a quantified group: (?:[^\\s]|[^\\s]){0,12}"]],
    [/(?:a|a){0,22}b/g, ["a quantified group: (?:a|a){0,22}"]],
    [/a{0,9}/g, ["a long bounded repeat: a{0,9}"]],
    [/(?=(?<![a])[a]+)/g, ["an unguarded run: [a]+"]],
  ])("shapeViolations of %s is %j", (pattern, expected) => {
    expect(shapeViolations(pattern)).toEqual(expected);
  });

  it.each([
    /(?<![a-z\d+.-])[a-z][a-z\d+.-]+:|:[/\\]/gi,
    /x|(?<![b])[b]+/g,
    /a{2,3}[*+]\*\+[\]+]/y,
    /https?|a{0,8}|\({1,2}/g,
    /(?<![\]a])[\]a]+[(]/g,
  ])("shapeViolations of %s is empty", (pattern) => {
    expect(shapeViolations(pattern)).toEqual([]);
  });

  it.each([
    ["[a-z]", ":", "", true],
    ["[a-z]", "[A]", "", true],
    ["[a-z]", "[A]", "i", false],
    ["[^\\s]", "x", "", false],
  ])("areDisjoint of %s and %s with flags %j is %s", (first, second, flags, expected) => {
    expect(areDisjoint(first, second, flags)).toBe(expected);
  });
});
