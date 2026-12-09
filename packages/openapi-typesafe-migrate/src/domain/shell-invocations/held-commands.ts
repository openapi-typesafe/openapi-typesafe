import type { LexedWord } from "../shell-lexer/word-parts.js";
import { literalWords } from "./literal-words.js";
import { isWrittenLine } from "./nested-scripts.js";

/**
 * How the commands of a value that variables hold are read (ADR-048, seventeenth review). A
 * value runs as code only where each variable that holds it may run: an `eval` or `sh -c` runs
 * each of its commands. Where the value runs only as a program word (`$CMD a.yaml`), the shell
 * splits it into words: its first command runs, and the operators and commands after it
 * (`cd . && npx openapi-typescript`) are literal words of that command, so they are no commands.
 * A value that nothing runs keeps its commands with their second shell's expansions as text, as
 * the program the tool reads for the variable (literal-words.ts).
 */

/** What the reading of a held command needs: its holders, its text and its words. */
interface HeldCommand {
  readonly heldBy?: readonly string[] | undefined;
  readonly script: object;
  readonly words: readonly { readonly start: number; readonly end: number }[];
  readonly lexed: readonly LexedWord[];
}

/** How the variables that hold values may run them. */
export interface HeldRuns {
  /** Whether a variable's value may run at all: as code or as words. */
  readonly isRead: (name: string) => boolean;
  /** Whether an `eval`, `sh -c` or the like runs a variable's value as code. */
  readonly isEvaluated: (name: string) => boolean;
}

const startOf = (command: HeldCommand): number =>
  command.words[0]?.start ?? Number.POSITIVE_INFINITY;

/** The first command of each held text, by where its first word starts. */
function firstCommands<T extends HeldCommand>(commands: readonly T[]): ReadonlyMap<object, T> {
  const first = new Map<object, T>();
  for (const command of commands) {
    const known = first.get(command.script);
    if (known === undefined || startOf(command) < startOf(known)) {
      first.set(command.script, command);
    }
  }
  return first;
}

/**
 * Whether a command is the first one of its held text or runs inside its words (`a[$(npx …)]`,
 * which an arithmetic use of the value runs): only the commands after its end are words.
 */
function isInFirst(command: HeldCommand, first: HeldCommand | undefined): boolean {
  const end = first?.words.at(-1)?.end ?? Number.NEGATIVE_INFINITY;
  return command === first || startOf(command) <= end;
}

/** The commands as the shell reads them (above); a command no variable holds is kept as it is. */
export function heldCommands<T extends HeldCommand>(
  commands: readonly T[],
  { isRead, isEvaluated }: HeldRuns,
): T[] {
  const held = commands.filter((command) => (command.heldBy ?? []).length > 0);
  const first = firstCommands(held);
  return commands.flatMap((command) => {
    const holders = command.heldBy ?? [];
    if (!holders.every(isRead)) {
      return [{ ...command, lexed: literalWords(command.lexed) }];
    }
    const isCode = isWrittenLine(holders) || holders.every(isEvaluated) || holders.length === 0;
    return isCode || isInFirst(command, first.get(command.script)) ? [command] : [];
  });
}
