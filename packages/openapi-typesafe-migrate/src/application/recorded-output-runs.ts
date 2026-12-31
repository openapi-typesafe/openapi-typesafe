import { type CodeFileUse, codeFileUse } from "../domain/code-file-uses.js";
import type { ProjectCommand } from "../domain/project-commands.js";
import { filePathOf } from "../domain/shell-invocations/data-destinations.js";
import { type ListedMatcher, listedPaths } from "./listed-run-paths.js";
import { isRecordedOutputName } from "./non-run-files.js";

/**
 * The recorded output that a command of the project gives a program as its commands (ADR-048,
 * "Repeated steps and recorded output"): `make -f build.log`, `docker build -f df.log`,
 * `parallel < cmds.log`, `cat cmds.log | xargs -L1 npx`. A `.log` file is taken for text that
 * nothing runs, so each program that the tool knows to run a file must answer here; the files that
 * a shell runs whole are found by its own reader (shell-run-files.ts).
 */

const LINE_KEY_SEPARATOR = ":";

/** A command and what its program runs of the files it is given. */
type Use = { readonly command: ProjectCommand; readonly use: CodeFileUse };

/** The commands of each line, since a pipe feeds a program from the commands beside it. */
function usesByLine(commands: readonly ProjectCommand[]): Iterable<readonly Use[]> {
  const byLine = new Map<string, Use[]>();
  for (const command of commands) {
    const key = `${command.path}${LINE_KEY_SEPARATOR}${command.line}`;
    const line = byLine.get(key) ?? [];
    line.push({ command, use: codeFileUse(command.values, command.folder) });
    byLine.set(key, line);
  }
  return byLine.values();
}

/** The words of a command that may name a file it is given, its input too. */
const givenWords = ({ values, input }: ProjectCommand): string[] => [
  ...values,
  ...(input === undefined ? [] : [filePathOf(input)]),
];

/** The recorded output among the files that the words of a command name. */
function namedOutput(
  command: ProjectCommand,
  { words, folders }: Pick<CodeFileUse, "words" | "folders">,
  matcher: ListedMatcher,
): string[] {
  return words
    .filter(isRecordedOutputName)
    .flatMap((written) => listedPaths({ ...command, written, folders }, matcher) ?? []);
}

/** The recorded output that the project's commands run (above). */
export function recordedOutputRuns(
  commands: readonly ProjectCommand[],
  matcher: ListedMatcher,
): string[] {
  if (![...matcher.listed].some(isRecordedOutputName)) {
    return [];
  }
  return [...usesByLine(commands)].flatMap((line) => {
    const isFed = line.some(({ use }) => use.runsInput);
    return line.flatMap(({ command, use }) =>
      namedOutput(command, isFed ? { ...use, words: givenWords(command) } : use, matcher),
    );
  });
}
