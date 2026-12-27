import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { checkSync } from "recheck";
import ts from "typescript";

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
 * recheck's automaton for the declaration reader of declared-type-names.ts takes 16 s of CPU
 * alone and 124 s at a load average of 160. The verdict counts recheck's steps, not time, so
 * this bound is only a stop for a hung check, about five times the slowest busy run.
 */
export const RECHECK_TEST_TIMEOUT_MS = 600_000;

/** A regular expression literal of a source file, as written, and how it grows. */
interface RegexVerdict {
  readonly literal: string;
  readonly verdict: string;
}

const SOURCE_FILE_RE = /\.ts$/;

/** A source file of the package, parsed. */
const parsed = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);

/** The TypeScript source files under a folder, however deep. */
export function sourceFilesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return sourceFilesUnder(path);
    }
    return SOURCE_FILE_RE.test(entry.name) ? [path] : [];
  });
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

const REG_EXP = "RegExp";
/** A checkout on Windows may write CRLF. */
const LINE_BREAK_RE = /\r?\n/;

/**
 * The regular expressions a source file builds at run time (`new RegExp(…)`, `RegExp(…)`), each
 * as its first line: recheck reads only literals, so each of these is named and argued for.
 */
export function builtRegexes(path: string): string[] {
  const source = parsed(path);
  const built: string[] = [];
  const visit = (node: ts.Node): void => {
    const isCall = ts.isNewExpression(node) || ts.isCallExpression(node);
    if (isCall && ts.isIdentifier(node.expression) && node.expression.text === REG_EXP) {
      built.push(node.getText(source).split(LINE_BREAK_RE)[0] ?? "");
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return built;
}

/** How the time of a regular expression literal grows: `safe`, or recheck's summary. */
export function regexVerdict(literal: string): string {
  const flagsStart = literal.lastIndexOf("/");
  const result = checkSync(literal.slice(1, flagsStart), literal.slice(flagsStart + 1), RECHECK_PARAMETERS);
  if (result.status === SAFE) {
    return SAFE;
  }
  return "complexity" in result ? `${result.status}: ${result.complexity.summary}` : result.status;
}

/** The literals of the source files whose time does not stay linear in the input. */
export const slowRegexes = (paths: readonly string[]): RegexVerdict[] =>
  paths
    .flatMap(regexLiterals)
    .map((literal) => ({ literal, verdict: regexVerdict(literal) }))
    .filter(({ verdict }) => verdict !== SAFE);
