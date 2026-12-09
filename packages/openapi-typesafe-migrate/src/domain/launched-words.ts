import { LAUNCHERS, type Launcher } from "./command-launchers.js";

/**
 * The words of the command that launchers run (ADR-048, nineteenth and twentieth reviews):
 * `corepack pnpm a`, `npx npm run a --`, `env CI=1 npm run a`, `pnpm dlx npm run a`,
 * `npm exec -- npm run a` run the program after them with the same words, so a call through
 * them runs the script as a call without them does. A program may carry its version
 * (`corepack pnpm@9.0.0`, `npx npm@10`). `xargs` appends the words of its input, which the
 * tool does not see, so a call through it passes words that are not known.
 */

const OPTION_PREFIX = "-";
const PATH_SEPARATOR = "/";
/** An assignment before the program: `NODE_ENV=ci npm run gen`. */
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
/** The launchers that run the command after them as it is, a package manager too. */
const PASS_THROUGH_NAMES: ReadonlySet<string> = new Set([
  ...["corepack", "npx", "pnpx", "bunx", "env", "cross-env", "time", "nice", "nohup", "exec"],
  ...["command", "builtin", "timeout", "sudo", "dotenv", "dotenvx run", "doppler run"],
  ...["npm exec", "npm x", "pnpm exec", "pnpm dlx", "yarn dlx", "yarn exec", "bun x", "xargs"],
]);
/** The launcher that appends the words of its input. */
const INPUT_LAUNCHER = "xargs";
/** Those words, as an expansion. */
const INPUT_WORDS = "$(xargs-input)";
/** A version after a program name: `pnpm@9.0.0`, `npm@10`. */
const VERSION_RE = /@[^@/]*$/;
const PASS_THROUGH: readonly Launcher[] = LAUNCHERS.filter(({ words }) =>
  PASS_THROUGH_NAMES.has(words.join(" ")),
);

/** A program's name without its folder and its version (`./bin/pnpm@9` is `pnpm`). */
export const baseNameOf = (word: string): string =>
  (word.split(PATH_SEPARATOR).at(-1) ?? "").replace(VERSION_RE, "");

/** The launcher that a command's words start with, if it is one that runs a package manager. */
const passThroughAt = (words: readonly string[]): Launcher | undefined =>
  PASS_THROUGH.find((launcher) =>
    launcher.words.every((word, index) => baseNameOf(words[index] ?? "") === word),
  );

/** An option of a launcher or an assignment it sets for the command (`env CI=1`). */
const isLauncherOption = (word: string): boolean =>
  word.startsWith(OPTION_PREFIX) || ASSIGNMENT_RE.test(word);

/** The words of the command that launchers run (above). */
export function launchedWords(values: readonly string[]): readonly string[] {
  const start = values.findIndex((value) => !ASSIGNMENT_RE.test(value));
  let words = values.slice(Math.max(start, 0));
  let isFromInput = false;
  for (
    let launcher = passThroughAt(words);
    launcher !== undefined;
    launcher = passThroughAt(words)
  ) {
    let at = launcher.words.length;
    while (at < words.length && isLauncherOption(words[at] as string)) {
      at += launcher.valueOptions.has(words[at] as string) ? 2 : 1;
    }
    isFromInput ||= launcher.words.join(" ") === INPUT_LAUNCHER;
    words = words.slice(at + launcher.operands);
  }
  return isFromInput ? [...words, INPUT_WORDS] : words;
}
