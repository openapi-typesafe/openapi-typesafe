import { argumentAssignments } from "./shell-assignments.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import type { ShellCommand } from "./shell-word-parts.js";

/**
 * The variables that a `make` call outside the Makefiles sets on its command line (ADR-048,
 * seventeenth review): `make gen V0='npx other'` in a CI step, a package.json script or a shell
 * script. A command-line value replaces every plain assignment of the name in the Makefile make
 * reads, so the name has that value as well as the file's own, as for a sub-make's
 * (make-chains.ts `calledState`): a use whose program goes through it gets a step, no rename.
 * Which Makefile such a call reads depends on where it runs, so the names count for each one.
 */

/** The names of the programs that run make. */
const MAKE_PROGRAMS: ReadonlySet<string> = new Set(["make", "gmake"]);
/** A text that can run make: one without the word runs none. */
const MAKE_WORD_RE = /\bg?make\b/;
const PATH_SEPARATOR = "/";
const NEWLINE = "\n";
/** The quotes and the keys before a command on a line of a config file: `- run:`, `"a": "`. */
const LINE_PREFIX_RE = /^[\s\-"']*(?:[\w.-]+["']?\s*:\s*["'|>]?\s*)?/;

/** The index of the word that runs make in a command, or -1. */
function makeIndex(command: ShellCommand): number {
  return command.findIndex((word) => {
    const name = word.value.slice(word.value.lastIndexOf(PATH_SEPARATOR) + 1);
    return MAKE_PROGRAMS.has(name);
  });
}

/** The names the make calls of one command line set, when it reads as one. */
function lineNames(line: string): string[] {
  const commands = PARSED_COMMAND_READER.commands(line.replace(LINE_PREFIX_RE, ""));
  return commands.flatMap((command) => {
    const at = makeIndex(command);
    return at < 0 ? [] : argumentAssignments(command.slice(at)).map(({ name }) => name);
  });
}

/** The names that the make calls of a text set on their command lines (above). */
export function commandLineOverrides(text: string): string[] {
  if (!MAKE_WORD_RE.test(text)) {
    return [];
  }
  return text
    .split(NEWLINE)
    .filter((line) => MAKE_WORD_RE.test(line))
    .flatMap(lineNames);
}
