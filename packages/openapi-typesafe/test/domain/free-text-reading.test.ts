import { describe, expect, it } from "vitest";
import { CharacterClass } from "../../src/domain/scanned-text.js";
import * as patterns from "../../src/domain/url-patterns.js";
import { unguardedRuns } from "./pattern-shape.js";
import { READING_MODULES, readingViolations } from "./reading-guard.js";

/**
 * The free-text scans of URL secrets read their text only through `ScannedText`, with patterns
 * that read a fixed number of characters from each place, so the count of the reader is what
 * they read (ADR-033).
 */

/** A module of the domain that holds `form` in a method of a class with a counted text. */
function fixtureOf(form: string): string {
  return [
    'import { CharacterClass, ScannedText } from "./scanned-text.js";',
    'import { type UrlStart, urlStartsOf } from "./url-starts.js";',
    'import { RUN_ENDS, URL_STARTS as PATTERN } from "./url-patterns.js";',
    "declare const raw: string;",
    "declare const all: readonly UrlStart[];",
    "declare const i: number, q: number, at: number, end: number;",
    "export class Fixture {",
    "  readonly #text: ScannedText;",
    "  constructor(text: ScannedText) { this.#text = text; }",
    "  read(text: ScannedText): void {",
    "    void CharacterClass; void ScannedText; void urlStartsOf; void PATTERN; void RUN_ENDS;",
    `    ${form}`,
    "  }",
    "}",
  ].join("\n");
}

/**
 * Ways to read the text around the count. `raw` stands for the text as a string, which no
 * method gives; `all` for the URL starts as an array, which `urlStartsOf` never gives.
 */
const BYPASS_FORMS: Readonly<Record<string, string>> = {
  "a string method": `raw.indexOf("?", q);`,
  "a copy of the text named text": `const text = this.#text.slice(0); text.indexOf("?", q);`,
  "a copy named read": `const read = text.slice(0); read.lastIndexOf("@", end);`,
  "optional chaining": `raw?.indexOf("?", q);`,
  "a pattern literal's test": String.raw`/[\s"<>]/.test(raw);`,
  "a pattern literal's exec": String.raw`/[^\s]*$/.exec(raw);`,
  "a method of a slice": `text.slice(0).split("");`,
  "a cast": `(raw as string).indexOf("?");`,
  "a method by name": `raw["indexOf"]("?");`,
  "an index": `void (raw[i] === " ");`,
  at: "raw.at(i);",
  "a spread": "void [...raw].length;",
  "for of": "for (const c of raw) { void c; }",
  "a method called on the text": `String.prototype.indexOf.call(raw, "?");`,
  "Symbol.match": "PATTERN[Symbol.match](raw);",
  "toLowerCase, trim and normalize": "raw.toLowerCase(); raw.trim(); raw.normalize();",
  "after a // in a string": `const s = "//"; void s; raw.indexOf("?");`,
  "an array of URL starts": "void all[i]; all.findIndex((s) => s.index > at);",
  "the URL starts kept": "const starts = urlStartsOf(text); starts.find((s) => s.index > at);",
  "a pattern's test on a counted text": "PATTERN.test(text as never);",
  "a template of the text": `void \`\${raw}\`;`,
  "a new uncounted text": `void new ScannedText("x");`,
  "a rule given inline": `text.holds((part) => part.length > 0, { start: 0, end: 1 });`,
  "a pattern made in place": "text.find(/x/g, 0);",
  "a set of characters read around the count": "RUN_ENDS.firstIn(raw, 0);",
  "a set of characters made in place": "void new CharacterClass(PATTERN as never);",
};

/** The fixture of each form, by its file name, and one with no form. */
const FORM_FILES: readonly (readonly [string, string])[] = Object.keys(BYPASS_FORMS).map(
  (name, index) => [name, `reading-fixture-${index}.ts`],
);
const CONTROL_FILE = "reading-control.ts";
const FIXTURES = new Map([
  ...FORM_FILES.map(([name, file]) => [file, fixtureOf(BYPASS_FORMS[name] ?? "")] as const),
  [CONTROL_FILE, fixtureOf("")],
]);

describe("free-text reading modules", () => {
  const violations = readingViolations([...READING_MODULES, ...FIXTURES.keys()], FIXTURES);

  it.each(READING_MODULES)("%s reads the text only through ScannedText", (module) => {
    expect(violations.get(module)).toEqual([]);
  });

  it("the reading check of a module with no read around the count finds nothing", () => {
    expect(violations.get(CONTROL_FILE)).toEqual([]);
  });

  it.each(FORM_FILES)("the reading check finds a read by %s", (_name, file) => {
    expect(violations.get(file)?.length).toBeGreaterThan(0);
  });
});

describe("url-patterns", () => {
  const all = Object.entries(patterns).filter(
    (entry): entry is [string, RegExp] => entry[1] instanceof RegExp,
  );

  it("url-patterns holds only patterns and sets of characters", () => {
    const others = Object.entries(patterns).filter(
      ([, value]) => !(value instanceof RegExp || value instanceof CharacterClass),
    );

    expect(others).toEqual([]);
  });

  it.each(all)("%s is a pattern that keeps its place, g or y", (_name, pattern) => {
    expect(pattern.global || pattern.sticky).toBe(true);
  });

  it.each(all)(
    "%s reads a fixed number of characters a try, but for a guarded run",
    (_, pattern) => {
      expect(unguardedRuns(pattern)).toEqual([]);
    },
  );

  it.each([
    [/a(?=[^\s"<>]*)/g, ['[^\\s"<>]*']],
    [/[^?#]*?@/y, ["[^?#]*?"]],
    [/(?<![a-z])[a-z]+:/y, ["[a-z]+"]],
    [/(?<![a-z])[a-z\d]+/g, ["[a-z\\d]+"]],
    [/(?:ab)+|a{2,}/g, ["b)+", "a{2,}"]],
    [/(?<![a-z])[a-z]+:|:(?<![b])[b]*/g, ["[b]*"]],
    [/(?<![a])[a]+[a]+/g, ["[a]+", "[a]+"]],
  ])("unguardedRuns of %s is %j", (pattern, expected) => {
    expect(unguardedRuns(pattern)).toEqual(expected);
  });

  it.each([/(?<![a-z\d+.-])[a-z][a-z\d+.-]+:|:[/\\]/gi, /x|(?<![b])[b]+/g, /a{2,3}[*+]\*\+[\]+]/y])(
    "unguardedRuns of %s is empty",
    (pattern) => {
      expect(unguardedRuns(pattern)).toEqual([]);
    },
  );
});
