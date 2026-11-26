import { readFileSync } from "node:fs";
import { checkSync } from "recheck";
import ts from "typescript";

/**
 * How the time of a regular expression grows on its worst input, as recheck finds it. It counts
 * the steps of its own matcher, so the verdict is the same on any machine, unlike a timing. The
 * pure JavaScript backend (vitest.config.ts) gives the same steps on every system, and a fixed
 * seed the same fuzzed inputs. Each pattern is checked twice: by automata theory where it can (a
 * lookaround needs the fuzzer), and by the seeded fuzzer, which also finds a bounded choice that
 * blows up (`(?:a|a){0,22}b`), which the automaton counts as a constant.
 */

const CHECKERS = ["auto", "fuzz"] as const;
const RANDOM_SEED = 1;
const SAFE = "safe";
const STICKY_FLAG = "y";
const GLOBAL_FLAG = "g";
/**
 * recheck's fuzzing takes about a second of CPU a pattern, and many times that under coverage
 * on a busy machine. The verdict counts steps, not time, so this bound only stops a hung check.
 */
export const RECHECK_TEST_TIMEOUT_MS = 120_000;

/** How the time of `pattern` grows: `safe`, or each checker's summary that is not. */
export function regexVerdict(pattern: RegExp): string {
  const verdicts = flagsToRate(pattern).flatMap((flags) =>
    CHECKERS.map((checker) => verdictOf(pattern.source, flags, checker)),
  );
  const unsafe = verdicts.filter((verdict) => verdict !== SAFE);
  return unsafe.length === 0 ? SAFE : unsafe.join("; ");
}

/**
 * The flags a pattern is rated with. recheck tries a sticky pattern only at the start of its
 * input, but a scan moves `lastIndex` along the text and tries it at each place, so a sticky
 * pattern is rated as a global one too.
 */
function flagsToRate(pattern: RegExp): string[] {
  if (!pattern.sticky) {
    return [pattern.flags];
  }
  const unsticky = pattern.flags.replace(STICKY_FLAG, "");
  return [pattern.flags, pattern.global ? unsticky : `${unsticky}${GLOBAL_FLAG}`];
}

function verdictOf(source: string, flags: string, checker: (typeof CHECKERS)[number]): string {
  const result = checkSync(source, flags, { checker, randomSeed: RANDOM_SEED, timeout: null });
  if (result.status === SAFE) {
    return SAFE;
  }
  const summary = "complexity" in result ? `: ${result.complexity.summary}` : "";
  return `${checker} /${flags} ${result.status}${summary}`;
}

/** The regular expression literals of a TypeScript source file, as patterns. */
export function regexLiteralsOf(path: string): RegExp[] {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
  const literals: RegExp[] = [];
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const text = node.getText(source);
      const flagsStart = text.lastIndexOf("/");
      literals.push(new RegExp(text.slice(1, flagsStart), text.slice(flagsStart + 1)));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return literals;
}
