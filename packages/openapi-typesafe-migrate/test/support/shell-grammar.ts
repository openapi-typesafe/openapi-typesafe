import { seededRandom } from "./seeded-random.js";

/**
 * A small grammar of shell and Makefile text for the differential fuzz (shell-fuzz.test.ts) and
 * the growth cases of each reader (reader-growth-cases.ts): old package names and near misses,
 * quotes of every kind, `$(…)`, `${…}`, backquotes, arithmetic, `$$` runs, `-c` strings, `/`
 * suffixes and the openers left unclosed that once made a reader scan to the end of the text.
 * One seed gives one sequence, so the first N pieces of a run of 4N are the pieces of a run of N.
 */

/** The text a generator picks from. */
export type Pick = <T>(items: readonly T[]) => T;

/** A piece picker over a seeded sequence. */
export function picker(seed: number): { pick: Pick; chance: (rate: number) => boolean } {
  const random = seededRandom(seed);
  return {
    pick: (items) => items[Math.floor(random() * items.length)] as never,
    chance: (rate) => random() < rate,
  };
}

export const OLD_NAMES = ["openapi-typescript", "openapi-fetch", "openapi-react-query"] as const;
const NEAR_MISSES = ["openapi-typescriptx", "xopenapi-typescript", "openapi_typescript", "openapi"];
const PLAIN = ["foo", "a.yaml", "-it", "--immutable", "x", "node_modules/.bin"];
const NAMES = [...OLD_NAMES, ...OLD_NAMES, ...NEAR_MISSES, ...PLAIN];
/** Shell expansions; `{V}` is replaced by a variable name. */
const SHELL_EXPANSIONS = ["$(V)", `\${V}`, "`V`", "$(npm bin)", "$((1+2))", "$V", "$1", "$@"];
const SUFFIXES = ["", "", "/x", "/bin/cli.js", ".cmd", "@1"];
const PROGRAMS = ["npx", "foo", "chronic", "node", "pnpm exec", "openapi-typescript"];
const SEPARATORS = [" ; ", " && ", " | ", " || "];
/** Openers left unclosed, which the shell reports and a reader must not scan from each. */
const OPEN = ["$(", "`", "${", "'", '"', "(", "$$(", "$$$$("];

/** One word of a few glued pieces: names, expansions, quotes and a suffix. */
export function shellWord({ pick, chance }: ReturnType<typeof picker>): string {
  const pieces = [chance(0.3) ? pick(SHELL_EXPANSIONS) : "", pick(NAMES)];
  if (chance(0.3)) {
    pieces.push(pick(SHELL_EXPANSIONS));
  }
  const word = `${pieces.join("")}${pick(SUFFIXES)}`;
  if (chance(0.15)) {
    return `'${word}'`;
  }
  return chance(0.15) ? `"${word}"` : word;
}

/** One shell command line: a program, its words, and now and then a `-c` string or a list. */
export function shellLine(random: ReturnType<typeof picker>): string {
  const words = Array.from({ length: 1 + Math.floor(random.chance(0.5) ? 3 : 1) }, () =>
    shellWord(random),
  );
  const command = `${random.pick(PROGRAMS)} ${words.join(" ")}`;
  if (random.chance(0.15)) {
    return `sh -c "${command.replaceAll('"', '\\"')}"`;
  }
  return random.chance(0.2) ? `${command}${random.pick(SEPARATORS)}${shellLine(random)}` : command;
}

/**
 * Pieces of adversarial text for the growth cases: words, and the openers left unclosed that a
 * reader scanning from each to the end of the text or line would make square.
 */
export function adversarialPieces(seed: number, count: number): string[] {
  const random = picker(seed);
  return Array.from({ length: count }, () =>
    random.chance(0.3) ? `${random.pick(NAMES)}${random.pick(OPEN)}` : shellWord(random),
  );
}
