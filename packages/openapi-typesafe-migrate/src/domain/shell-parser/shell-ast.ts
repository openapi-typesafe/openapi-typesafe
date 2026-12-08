import type { LexedWord } from "../shell-lexer/word-parts.js";
import type { Span } from "../source/span.js";

/**
 * The shell AST of ADR-048: a POSIX subset (lists, pipelines, simple commands, subshells, `{ }`
 * groups, functions, `if`, `while`, `until`, `for`, `case`) over the words of the lexer. Every
 * span is a span of the lexed text. A part the parser does not read (past the depth limit, or
 * after a syntax error, where bash runs nothing) is an `Unread` node, never a gap.
 */

/** A here-document that a redirection opens, and its body: data, or a script for `| sh`. */
export interface Heredoc {
  readonly delimiter: string;
  /** A quoted delimiter (`<<'EOF'`) keeps the body as written: no expansion runs in it. */
  readonly isQuoted: boolean;
  /** `<<-` takes the leading tabs off each body line. */
  readonly stripsTabs: boolean;
  /** The body without its delimiter line, or undefined when the text ends before it. */
  readonly body: Span | undefined;
}

/** A redirection: its operator, its target word, and the here-document it opens. */
export interface Redirect {
  readonly operator: string;
  readonly target: LexedWord;
  readonly heredoc: Heredoc | undefined;
}

/** Words between control operators: assignments, the program and its arguments. */
export interface SimpleCommand {
  readonly kind: "simple";
  readonly span: Span;
  readonly words: readonly LexedWord[];
  readonly redirects: readonly Redirect[];
}

/** `( list )`, or `{ list; }`. */
export interface GroupCommand {
  readonly kind: "subshell" | "group";
  readonly span: Span;
  readonly body: CommandList;
  readonly redirects: readonly Redirect[];
}

/** `if list; then list; [elif list; then list;]... [else list;] fi`. */
export interface IfCommand {
  readonly kind: "if";
  readonly span: Span;
  readonly branches: readonly { readonly condition: CommandList; readonly body: CommandList }[];
  readonly otherwise: CommandList | undefined;
  readonly redirects: readonly Redirect[];
}

/** `while list; do list; done`, or `until`. */
export interface LoopCommand {
  readonly kind: "loop";
  readonly span: Span;
  readonly condition: CommandList;
  readonly body: CommandList;
  readonly redirects: readonly Redirect[];
}

/** `for name [in words]; do list; done`, `for ((…)); do list; done`, or bash's `select`. */
export interface ForCommand {
  readonly kind: "for";
  readonly keyword: "for" | "select";
  readonly span: Span;
  readonly name: LexedWord;
  readonly items: readonly LexedWord[];
  readonly body: CommandList;
  readonly redirects: readonly Redirect[];
}

/** One clause of a `case`: its patterns and its list. */
export interface CaseClause {
  readonly patterns: readonly LexedWord[];
  readonly body: CommandList;
}

/** `case word in [(]pattern[|pattern]...) list ;; ... esac`. */
export interface CaseCommand {
  readonly kind: "case";
  readonly span: Span;
  readonly subject: LexedWord;
  readonly clauses: readonly CaseClause[];
  readonly redirects: readonly Redirect[];
}

/** `name() compound-command`, or bash's `function name`. */
export interface FunctionDefinition {
  readonly kind: "function";
  readonly span: Span;
  readonly name: LexedWord;
  readonly body: Command;
}

/** bash's `coproc [name] command`: the command runs in the background with a pipe to it. */
export interface CoprocCommand {
  readonly kind: "coproc";
  readonly span: Span;
  readonly name: LexedWord | undefined;
  readonly body: Command;
}

/** Why a part is not read. */
export type UnreadReason = "depth" | "syntax";

/** Text the parser does not read; the policy gives it a step, never silence. */
export interface Unread {
  readonly kind: "unread";
  readonly span: Span;
  readonly reason: UnreadReason;
  /** Where the malformed word that stopped the parse starts, when one did. */
  readonly malformedAt?: number;
}

export type Command =
  | SimpleCommand
  | GroupCommand
  | IfCommand
  | LoopCommand
  | ForCommand
  | CaseCommand
  | FunctionDefinition
  | CoprocCommand
  | Unread;

/** `[!] command [| command]...`. */
export interface Pipeline {
  readonly commands: readonly Command[];
  /** Whether each command is joined to the next by `|&`, which pipes its error too. */
  readonly errorPipes?: readonly boolean[];
  /** Whether `!` inverts its status, so a failing command in it does not end a `set -e` shell. */
  readonly isNegated?: boolean;
}

/** Pipelines joined by `&&` and `||`. */
export interface AndOrList {
  readonly pipelines: readonly Pipeline[];
}

/** And-or lists separated by `;`, `&` or line breaks. */
export type CommandList = readonly AndOrList[];

/** A parsed script. */
export interface ShellScript {
  readonly body: CommandList;
}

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
