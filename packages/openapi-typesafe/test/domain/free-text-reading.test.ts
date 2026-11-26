import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { textReadsOf } from "./boundary-guard.js";
import { DOMAIN_DIRECTORY, domainFile, domainProgram } from "./guard-program.js";
import { READING_MODULES, readingViolations } from "./reading-guard.js";

/**
 * The free-text scans of URL secrets read their text only through `ScannedText`, with patterns
 * that read a fixed number of characters from each place, so the count of the reader is what
 * they read (ADR-033).
 */

/**
 * A module of the domain that holds `form` in a method of a class with a counted text, and `top`
 * at its top level.
 */
function fixtureOf(form: string, top = ""): string {
  return [
    top,
    'import { CharacterClass, ScannedText } from "./scanned-text.js";',
    'import { isParsedAuthority } from "./url-syntax.js";',
    'import { type UrlStart, urlStartsOf } from "./url-starts.js";',
    'import { RUN_ENDS, URL_STARTS as PATTERN } from "./url-patterns.js";',
    "declare const raw: string;",
    "declare const boxed: String;",
    "declare const all: readonly UrlStart[];",
    "declare const i: number, q: number, at: number, end: number;",
    "export class Fixture {",
    "  readonly #text: ScannedText;",
    "  constructor(text: ScannedText) { this.#text = text; }",
    "  read(text: ScannedText): void {",
    "    void CharacterClass; void ScannedText; void urlStartsOf; void PATTERN; void RUN_ENDS;",
    "    void isParsedAuthority;",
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
  // `boxed` stands for the text held as a String object, not the primitive.
  "a String object's method": `boxed.indexOf("?", q);`,
  "a generic helper over a string-like T":
    "const last = <T extends { lastIndexOf(c: string, f: number): number }>(s: T) =>" +
    ' s.lastIndexOf("@", end); last(boxed);',
  "a generic helper over T extends string": "const f = <T extends string>(s: T) => s; void f;",
  "Array.from of the text": "void Array.from(boxed).length;",
  "a Map of split parts": `void new Map(boxed.split("").entries()).size;`,
  "localeCompare of a String object": `void boxed.localeCompare("x");`,
  "split of a String object": `void boxed.split("?").length;`,
  "the entries of the counted text": "void Object.entries(text).length;",
  "a rule called outside holds": `void isParsedAuthority("http:", "h");`,
  "a rule of url-syntax.ts that keeps a part, then a call of it":
    "text.holds(isParsedAuthority, { start: 0, end: text.length }, { start: 0, end: 0 });" +
    ' void isParsedAuthority("", "");',
};

/** Ways around the count at the top level of a module. */
const TOP_FORMS: Readonly<Record<string, string>> = {
  "a default parameter of the entry": [
    'import { redactedText } from "./scanned-text.js";',
    'import { urlSecretRanges } from "./free-text-urls.js";',
    'export function redactUrlSecrets(message: string, _n = message.split("").length): string {',
    "  return redactedText(message, urlSecretRanges);",
    "}",
  ].join("\n"),
  "an import of a module that no check sees": 'import { peekFrom } from "./leak-helper.js";',
  "an import of a package": 'import { inspect } from "node:util";',
};

const RULE_SOURCE = readFileSync(path.join(DOMAIN_DIRECTORY, "url-syntax.ts"), "utf8");
const RULE_SIGNATURE = "export function rule(part: string, other: string): boolean {";
/**
 * Rules of url-syntax.ts that read or keep a part around the count of `holds`, each with the one
 * thing the rule check refuses in it.
 */
const RULE_FORMS: Readonly<Record<string, readonly [string, string]>> = {
  "a part kept in module state": [
    'let kept = "";\nexport const keep = (part: string): boolean => part === kept;',
    "a variable that is not const",
  ],
  "an assignment to module state": [
    `const box = { part: "" };\n${RULE_SIGNATURE}\n  box.part = part;\n  return part === other;\n}`,
    "an assignment",
  ],
  "an update of module state": [
    `const counter = { n: 0 };\n${RULE_SIGNATURE}\n  counter.n++;\n  return part === other;\n}`,
    "an update",
  ],
  "a loop over the parts": [
    `${RULE_SIGNATURE}\n  for (const each of [part, other]) {\n    if (each === "") {\n      return false;\n    }\n  }\n  return true;\n}`,
    "a loop",
  ],
  "an inner function": [
    `${RULE_SIGNATURE}\n  const later = () => part;\n  return later !== undefined && part === other;\n}`,
    "an inner function",
  ],
  "a regular expression literal": [
    `${RULE_SIGNATURE}\n  return /x/ !== undefined && part === other;\n}`,
    "a regular expression literal",
  ],
  "a spread of a part": [
    `${RULE_SIGNATURE}\n  return [...part, ...other] !== undefined;\n}`,
    "a spread",
  ],
  "a member of a part": [
    `${RULE_SIGNATURE}\n  return part.length > other.length;\n}`,
    "a member of a string",
  ],
  "a call of something else than the URL parser": [
    `${RULE_SIGNATURE}\n  return Boolean(part) && Boolean(other);\n}`,
    "a call",
  ],
  "a const arrow rule with a member of a part": [
    "export const isLong = (part: string): boolean => part.length > 9;",
    "a member of a string",
  ],
  "an import": ['import { inspect } from "node:util";\nexport const shown = inspect;', "an import"],
};

/** The fixture of each form, by its file name, and one with no form. */
const FORM_FILES: readonly (readonly [string, string])[] = Object.keys(BYPASS_FORMS).map(
  (name, index) => [name, `reading-fixture-${index}.ts`],
);
const TOP_FILES: readonly (readonly [string, string])[] = Object.keys(TOP_FORMS).map(
  (name, index) => [name, `reading-top-fixture-${index}.ts`],
);
const RULE_FILES: readonly (readonly [string, string])[] = Object.keys(RULE_FORMS).map(
  (name, index) => [name, `rule-fixture-${index}.ts`],
);
const CONTROL_FILE = "reading-control.ts";
const RULE_CONTROL_FILE = "rule-control.ts";
const FIXTURES = new Map([
  ...FORM_FILES.map(([name, file]) => [file, fixtureOf(BYPASS_FORMS[name] ?? "")] as const),
  ...TOP_FILES.map(([name, file]) => [file, fixtureOf("", TOP_FORMS[name])] as const),
  ...RULE_FILES.map(([name, file]) => [file, `${RULE_SOURCE}\n${RULE_FORMS[name]?.[0]}`] as const),
  [CONTROL_FILE, fixtureOf("")],
  [RULE_CONTROL_FILE, RULE_SOURCE],
]);
const RULE_FIXTURES = new Set([...RULE_FILES.map(([, file]) => file), RULE_CONTROL_FILE]);

describe("free-text reading modules", () => {
  const names = [...READING_MODULES, "url-syntax.ts", ...FIXTURES.keys()];
  const violations = readingViolations(names, FIXTURES, RULE_FIXTURES);

  it.each(READING_MODULES)("%s reads the text only through ScannedText", (module) => {
    expect(violations.get(module)).toEqual([]);
  });

  it("url-syntax.ts holds rules that read each part once and keep nothing", () => {
    expect(violations.get("url-syntax.ts")).toEqual([]);
  });

  it("the reading check of a module with no read around the count finds nothing", () => {
    expect([violations.get(CONTROL_FILE), violations.get(RULE_CONTROL_FILE)]).toEqual([[], []]);
  });

  it.each([...FORM_FILES, ...TOP_FILES])("the reading check finds a read by %s", (_name, file) => {
    expect(violations.get(file)?.length).toBeGreaterThan(0);
  });

  it.each(RULE_FILES)("the rule check finds %s, for its reason", (name, file) => {
    const reason = RULE_FORMS[name]?.[1] ?? "";

    const reasons = (violations.get(file) ?? []).map((found) => found.split(": ")[1]);

    expect([...new Set(reasons)]).toEqual([reason]);
  });
});

/**
 * The reads of text that the counted methods of scanned-text.ts make, each weighed in its count
 * (`slice` for a part that `lastIndexIn` and `holds` count, the patterns' `exec` and `test`), and
 * the two slices that build the hidden text once.
 */
const KNOWN_TEXT_READS: readonly string[] = [
  "constructor: ONE_CHARACTER.test()",
  "constructor: ONE_LITERAL.exec()",
  "constructor: this.firstIn()",
  "includesAt: text.charCodeAt",
  "includesAt: this.firstIn()",
  "includesAt: text.charAt",
  "firstIn: text.indexOf()",
  "firstIn: text.indexOf",
  "firstIn: this.#pattern.test()",
  "length: this.#text.length",
  "find: this.#text.length",
  "find: pattern.exec()",
  "indexOfAny: this.#text.length",
  "indexOfAny: characters.firstIn()",
  "indexOfAny: this.#text.length",
  "isAnyAt: this.#text.length",
  "isAnyAt: characters.includesAt()",
  "isAt: this.#text.length",
  "isAt: pattern.test()",
  "lastIndexIn: this.#text.slice(start, end).lastIndexOf()",
  "lastIndexIn: this.#text.slice(start, end).lastIndexOf",
  "lastIndexIn: this.#text.slice",
  "startsWith: prefix.length",
  "startsWith: this.#text.startsWith()",
  "startsWith: this.#text.startsWith",
  "holds: this.#text.slice",
  "holds: this.#text.slice",
  "holds: firstText.length",
  "holds: secondText.length",
  "holds: rule()",
  "withHidden: this.#text.length",
  "withHidden: hiddenIn()",
  "#noMatchEnd: this.#text.length",
  "hiddenIn: text.slice",
  "hiddenIn: text.slice",
  "redactedText: hiddenIn()",
];

describe("scanned-text", () => {
  it("scanned-text.ts reads its text only where a counted method or the hiding does", () => {
    const program = domainProgram(["scanned-text.ts"], new Map());

    const reads = textReadsOf(domainFile(program, "scanned-text.ts"), program.getTypeChecker());

    expect(reads).toEqual(KNOWN_TEXT_READS);
  });
});
