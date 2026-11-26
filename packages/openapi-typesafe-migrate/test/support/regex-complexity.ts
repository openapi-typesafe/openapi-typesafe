import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import ts from "@typescript/typescript6";
import { checkSync } from "recheck";

/**
 * The time a regular expression takes on its worst input, as recheck finds it: by automata
 * theory, or by a seeded search for slow inputs where the expression has back references. It
 * counts the steps of its own matcher, so the verdict is the same on any machine, unlike a
 * timing of one long input. The pure JavaScript backend (vitest.config.ts) gives the same
 * steps on every system.
 */
const RECHECK_PARAMETERS = { checker: "auto", randomSeed: 1, timeout: null } as const;
const SAFE = "safe";
/**
 * recheck's fuzzing takes seconds of CPU per import closure, and many times that under
 * coverage on a busy machine. The verdict counts recheck's steps, not time, so this bound is
 * only a stop for a hung check, far above any run.
 */
export const RECHECK_TEST_TIMEOUT_MS = 120_000;

/** A regular expression literal of a source file, as written, and how it grows. */
export interface RegexVerdict {
  readonly literal: string;
  readonly verdict: string;
}

const SOURCE_EXTENSION = ".ts";
const SCRIPT_EXTENSION_RE = /\.js$/;
const RELATIVE_PREFIX = ".";

/** A source file of the package, parsed. */
const parsed = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);

/** The source files a file imports by relative path, itself included, however deep. */
export function importedSources(path: string): string[] {
  const found = new Set([path]);
  for (const file of found) {
    for (const statement of parsed(file).statements) {
      const specifier = ts.isImportDeclaration(statement)
        ? (statement.moduleSpecifier as ts.StringLiteral).text
        : "";
      if (specifier.startsWith(RELATIVE_PREFIX)) {
        found.add(resolve(dirname(file), specifier.replace(SCRIPT_EXTENSION_RE, SOURCE_EXTENSION)));
      }
    }
  }
  return [...found];
}

/** The regular expression literals of a TypeScript source file, as written (`/a+/g`). */
export function regexLiterals(path: string): string[] {
  const source = parsed(path);
  const literals: string[] = [];
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      literals.push(node.getText(source));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return literals;
}

/** How the time of a regular expression literal grows: `safe`, or recheck's summary. */
export function regexVerdict(literal: string): string {
  const flagsStart = literal.lastIndexOf("/");
  const result = checkSync(
    literal.slice(1, flagsStart),
    literal.slice(flagsStart + 1),
    RECHECK_PARAMETERS,
  );
  if (result.status === SAFE) {
    return SAFE;
  }
  return "complexity" in result ? `${result.status}: ${result.complexity.summary}` : result.status;
}

/**
 * The literals of a source file and of every file it imports whose time does not stay linear in
 * the input.
 */
export const slowRegexes = (path: string): RegexVerdict[] =>
  importedSources(path)
    .flatMap(regexLiterals)
    .map((literal) => ({ literal, verdict: regexVerdict(literal) }))
    .filter(({ verdict }) => verdict !== SAFE);
