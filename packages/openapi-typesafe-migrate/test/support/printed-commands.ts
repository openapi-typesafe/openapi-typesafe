import { lexShell } from "../../src/domain/shell-lexer/shell-lexer.js";
import type { LexedWord, ShellToken } from "../../src/domain/shell-lexer/word-parts.js";

/**
 * Whether a command line that `make -n` prints runs the generator: the program word of one of
 * its commands, after assignments and launchers, is `openapi-typescript` (a path to it, or with
 * a version). A name in an argument (`echo openapi-typescript`, `cat openapi-typescript.yaml`),
 * in a comment, or in another package's name (`openapi-typescript-codegen`) runs nothing, so a
 * substring match would call such a line a run.
 */

const PROGRAM_RE = /(?:^|\/)openapi-typescript(?:@[^/\s]*)?$/;
const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
const LAUNCHERS: ReadonlySet<string> = new Set([
  "npx",
  "bunx",
  "chronic",
  "env",
  "time",
  "exec",
  "nohup",
  "command",
]);
/** Package managers that launch a program after one of these subcommands. */
const SUBCOMMANDS: Readonly<Record<string, ReadonlySet<string>>> = {
  pnpm: new Set(["exec", "dlx"]),
  yarn: new Set(["exec", "dlx"]),
  npm: new Set(["exec", "x"]),
};
const REDIRECTIONS: ReadonlySet<string> = new Set(["<", ">", ">>", "<<", "<<-", "<<<", ">&", "<&"]);

/**
 * The text of a word with its quotes taken off, or "" when an expansion is in it: make printed
 * the command after its own expansion, so a shell expansion names no program the oracle knows.
 */
function plainText(text: string, word: LexedWord): string {
  let value = "";
  for (const part of word.parts) {
    if (part.kind === "literal") {
      value += text.slice(part.span.start, part.span.end);
    } else if (part.kind === "single-quoted" || part.kind === "double-quoted") {
      value += text.slice(part.body.start, part.body.end);
    } else {
      return "";
    }
  }
  return value;
}

/** The commands of a token list: the words between control operators, without redirections. */
function commandsOf(tokens: readonly ShellToken[]): LexedWord[][] {
  const commands: LexedWord[][] = [[]];
  let isRedirectTarget = false;
  for (const token of tokens) {
    if (token.kind === "word") {
      if (!isRedirectTarget) {
        commands[commands.length - 1]?.push(token);
      }
      isRedirectTarget = false;
    } else if (token.kind === "operator" && REDIRECTIONS.has(token.operator)) {
      isRedirectTarget = true;
    } else {
      commands.push([]);
    }
  }
  return commands;
}

/** The program word of a command: the first word after assignments, launchers and flags. */
function programOf(words: readonly string[]): string | undefined {
  let at = 0;
  while (at < words.length) {
    const word = words[at];
    const next = words[at + 1] ?? "";
    if (
      word !== undefined &&
      (ASSIGNMENT_RE.test(word) || LAUNCHERS.has(word) || word[0] === "-")
    ) {
      at++;
    } else if (word !== undefined && SUBCOMMANDS[word]?.has(next) === true) {
      at += 2;
    } else {
      return word;
    }
  }
  return undefined;
}

/** Whether one of the printed lines runs the generator. */
export function printsGenerator(output: string): boolean {
  return output.split("\n").some((line) => {
    const { tokens } = lexShell({ text: line });
    return commandsOf(tokens).some((command) => {
      const program = programOf(command.map((word) => plainText(line, word)));
      return program !== undefined && PROGRAM_RE.test(program);
    });
  });
}
