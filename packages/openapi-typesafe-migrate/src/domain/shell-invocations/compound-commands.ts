import type { LexedWord } from "../shell-lexer/word-parts.js";
import type { Command, CommandList } from "../shell-parser/shell-ast.js";

/** A command with lists inside it. */
export type CompoundCommand = Exclude<
  Command,
  { readonly kind: "simple" | "unread" | "function" | "coproc" }
>;

/** The scripts in words that a compound command expands: `for` items, `case` words. */
export function compoundWords(command: CompoundCommand): readonly LexedWord[] {
  if (command.kind === "for") {
    // `for ((…))` has its arithmetic where a `for` has its name.
    return [command.name, ...command.items];
  }
  return command.kind === "case"
    ? [command.subject, ...command.clauses.flatMap((clause) => clause.patterns)]
    : [];
}

/** The lists inside a compound command. */
export function compoundLists(command: CompoundCommand): CommandList[] {
  switch (command.kind) {
    case "subshell":
    case "group":
      return [command.body];
    case "if":
      return [
        ...command.branches.flatMap((branch) => [branch.condition, branch.body]),
        ...(command.otherwise === undefined ? [] : [command.otherwise]),
      ];
    case "loop":
      return [command.condition, command.body];
    case "for":
      return [command.body];
    case "case":
      return command.clauses.map((clause) => clause.body);
  }
}
