import { LAUNCHERS, type Launcher } from "./command-launchers.js";
import { appendAll } from "./list-append.js";

/**
 * The words of the command that launchers run (ADR-048, nineteenth and twentieth reviews):
 * `corepack pnpm a`, `npx npm run a --`, `env CI=1 npm run a`, `pnpm dlx npm run a`,
 * `npm exec -- npm run a` run the program after them with the same words, so a call through
 * them runs the script as a call without them does. A program may carry its version
 * (`corepack pnpm@9.0.0`, `npx npm@10`). `xargs` appends the words of its input, which the
 * tool does not see, so a call through it passes words that are not known. The variables set on
 * the way (`NPM_CONFIG_PREFIX=web npm run a`, `env npm_config_prefix=web …`) and a launcher
 * that moves the folder (`env -C web`, `sudo -D web`) are kept for the package manager reader
 * (manager-invocations.ts, ADR-048 twenty-first review).
 */

/** The command that launchers run, with what they set for it. */
export interface LaunchedCommand {
  readonly words: readonly string[];
  /** The names of the variables set for it: assignments before it and in `env`. */
  readonly settings: readonly string[];
  /** Whether a launcher runs it in another folder (`env -C web`, `env --chdir=web`). */
  readonly isRelocated: boolean;
  /** Whether a launcher appends the words of its input (`xargs`): the last word stands for them. */
  readonly isFromInput: boolean;
}

const OPTION_PREFIX = "-";
const PATH_SEPARATOR = "/";
const ASSIGN = "=";
/** An assignment before the program: `NODE_ENV=ci npm run gen`. */
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
/** The launchers that run the command after them as it is, a package manager too. */
const PASS_THROUGH_NAMES: ReadonlySet<string> = new Set([
  ...["corepack", "npx", "pnpx", "bunx", "env", "cross-env", "time", "nice", "nohup", "exec"],
  ...["command", "builtin", "timeout", "sudo", "dotenv", "dotenvx run", "doppler run", "stdbuf"],
  "env-cmd",
  ...["npm exec", "npm x", "pnpm exec", "pnpm dlx", "yarn dlx", "yarn exec", "bun x", "xargs"],
]);
/** The options of launchers that run the command in another folder, in any written form. */
const RELOCATING_OPTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ["npx", ["-C", "--prefix"]],
  ["npm exec", ["-C", "--prefix"]],
  ["npm x", ["-C", "--prefix"]],
  ["env", ["-C", "--chdir"]],
  ["sudo", ["-D", "--chdir"]],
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

/** Whether a launcher's option moves the folder: `-C web`, `-Cweb`, `--chdir=web`. */
function isRelocating(launcher: Launcher, word: string): boolean {
  const options = RELOCATING_OPTIONS.get(launcher.words.join(" ")) ?? [];
  return options.some((option) =>
    option.startsWith("--")
      ? word === option || word.startsWith(`${option}${ASSIGN}`)
      : word.startsWith(option),
  );
}

/** The name an assignment word sets. */
const assignedName = (word: string): string => word.slice(0, word.indexOf(ASSIGN));

/** The command that launchers run, with what they set (above). */
export function launchedCommand(values: readonly string[]): LaunchedCommand {
  const start = values.findIndex((value) => !ASSIGNMENT_RE.test(value));
  let words = values.slice(start === -1 ? values.length : start);
  const settings = values.slice(0, values.length - words.length).map(assignedName);
  let isFromInput = false;
  let isRelocated = false;
  for (let launcher = passThroughAt(words); launcher; launcher = passThroughAt(words)) {
    let at = launcher.words.length;
    while (at < words.length && isLauncherOption(words[at] as string)) {
      const word = words[at] as string;
      isRelocated ||= isRelocating(launcher, word);
      appendAll(settings, ASSIGNMENT_RE.test(word) ? [assignedName(word)] : []);
      at += launcher.valueOptions.has(word) ? 2 : 1;
    }
    isFromInput ||= launcher.words.join(" ") === INPUT_LAUNCHER;
    words = words.slice(at + launcher.operands);
  }
  const launched = isFromInput ? [...words, INPUT_WORDS] : words;
  return { words: launched, settings, isRelocated, isFromInput };
}

/** The words of the command that launchers run (above). */
export const launchedWords = (values: readonly string[]): readonly string[] =>
  launchedCommand(values).words;
