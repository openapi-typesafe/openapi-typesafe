import { commandRoles } from "../command-roles.js";
import { inlineCode } from "../inline-code.js";
import { placeholderArgumentsOf } from "../runner-placeholders.js";
import {
  argumentAssignments,
  holdsCommandLine,
  type ShellAssignment,
  shellAssignments,
} from "../shell-assignments.js";
import { backquoteScript } from "../shell-lexer/backquote-scripts.js";
import { parameterFormOf } from "../shell-lexer/parameter-forms.js";
import type { LexedScript } from "../shell-lexer/shell-lexer.js";
import type {
  ArrayListPart,
  LexedWord,
  ParamPart,
  SubstPart,
  WordPart,
} from "../shell-lexer/word-parts.js";
import { shellScript } from "../shell-scripts.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { takesTextArguments } from "./safe-programs.js";
import { type ExpandedText, expandedParts, joinedWords, type ScriptText } from "./script-text.js";

/**
 * The scripts inside the words of a simple command, which the InvocationFinder reads as scripts
 * of their own: a substitution's body, a backquote's script, the word of a parameter expansion
 * (`${GEN:-npx openapi-typescript}`), the `-c` word of a shell, a quoted command line, and the
 * value of an assignment that holds a command line. The code of `python3 -c '…'` is no script.
 */

/**
 * A script in a word: tokens of the same text, a span to lex again, or a derived text. A span of
 * `words` holds no commands, only words whose expansions the shell evaluates: arithmetic
 * (`$((…))`, `((…))`) and the body of a parameter expansion (`${a[$(…)]}`, `${x#$(…)}`).
 */
export type NestedScript =
  | {
      readonly kind: "part";
      readonly part: SubstPart | ArrayListPart;
      /** The lexed text whose index holds the part, when it is not the script's own. */
      readonly lexed?: LexedScript;
    }
  | {
      readonly kind: "span";
      readonly span: Span;
      /** Whether a second shell runs the text (a quoted here-document): else it is a word's. */
      readonly isShellScript?: boolean;
    }
  | { readonly kind: "words"; readonly span: Span }
  | {
      readonly kind: "derived";
      readonly expanded: ExpandedText;
      readonly isNamedInPlace: boolean;
      /** The backquote whose script it is: what its commands write is written there. */
      readonly backquote?: Span;
      /** What runs the text, for a second shell's script; none for a text that may not run. */
      readonly sink?: ScriptSink | undefined;
      /** The arguments a runner fills the text's placeholders with (runner-placeholders.ts). */
      readonly placeholderArgs?: readonly string[] | undefined;
    };

/**
 * What runs a script that a word holds: a second shell now (eval, `sh -c`, a shell's
 * here-document), a variable's value, which runs where an eval or `sh -c` expands it, or a
 * program the tool does not know, which may run its data (`mapfile < <(…)`).
 */
export type ScriptSink =
  | { readonly kind: "run" }
  | {
      readonly kind: "variable";
      readonly name: string;
      /** An array's list (`a=(…)`): its words are the values that `"${a[*]}"` joins. */
      readonly isArray?: boolean;
    }
  | { readonly kind: "data" };

const RUN: ScriptSink = { kind: "run" };

/** A script whose text is derived: a word after quote removal, a backquote's script. */
export type DerivedScript = Extract<NestedScript, { readonly kind: "derived" }>;

/**
 * A word whose text is read as a script, and that script. The words of `eval` are one script:
 * its last word holds it, and the words before have none of their own.
 */
export interface HoldingWord {
  readonly word: ShellWord;
  readonly script?: NestedScript;
}

/** The body of `${NAME-word}`, `${NAME:=word}`, `${NAME:+word}`: the head before the word. */
const EXPANSION_HEAD_RE = /^[A-Za-z_]\w*:?[-=+]/;
const EVAL = "eval";
const END_OF_OPTIONS = "--";
/** A quoted word with one of these in it may be a command line (`concurrently "a && b"`). */
const COMMAND_LINE_RE = /[\s;&|()`]/;

/**
 * The script of a parameter expansion: its word read as a command line (`${GEN:-npx …}`), which
 * a later `$GEN` runs, or else the words of its body, whose expansions the shell evaluates.
 */
function parameterScript(script: ScriptText, part: ParamPart): NestedScript {
  const head = EXPANSION_HEAD_RE.exec(script.text.slice(part.body.start, part.body.end))?.[0];
  return head === undefined
    ? { kind: "words", span: part.body }
    : { kind: "span", span: { start: part.body.start + head.length, end: part.body.end } };
}

/** The scripts of the expansions in some parts, in order: every one the shell evaluates. */
export function expansionScripts(script: ScriptText, parts: readonly WordPart[]): NestedScript[] {
  return parts.flatMap((part): NestedScript[] => {
    switch (part.kind) {
      case "subst":
        return [{ kind: "part", part }];
      case "backquote": {
        const expanded = { derived: backquoteScript(script.text, part), holes: [] };
        return [{ kind: "derived", expanded, isNamedInPlace: true, backquote: part.span }];
      }
      case "double-quoted":
        return expansionScripts(script, part.parts);
      case "arith":
        return [{ kind: "words", span: part.body }];
      case "param":
        return [parameterScript(script, part)];
      default:
        return [];
    }
  });
}

/** Whether parts are one parameter that gives only words of the callers (`"${@: -1}"`). */
function isOnlyParameter(text: string, [part, ...rest]: readonly WordPart[]): boolean {
  const form =
    part?.kind === "param" && rest.length === 0
      ? parameterFormOf(text.slice(part.span.start, part.span.end))
      : undefined;
  return form?.kind === "positional" || (form?.kind === "open-positional" && form.isWhole === true);
}

/** Whether a word is one quoted string that holds a command line. */
function isQuotedCommandLine(text: string, word: LexedWord, value: string): boolean {
  const [part, ...rest] = word.parts;
  const isQuoted = part?.kind === "single-quoted" || part?.kind === "double-quoted";
  if (!isQuoted || !part.isClosed || rest.length > 0 || !COMMAND_LINE_RE.test(value)) {
    return false;
  }
  return part.kind === "single-quoted" || !isOnlyParameter(text, part.parts);
}

/** The script that the value of an assignment holds. */
function assignmentScript(script: ScriptText, word: LexedWord, found: ShellAssignment) {
  const from = word.span.start + found.head;
  const expanded = expandedParts(script.text, word.parts, from);
  const isArray = word.parts.some((part) => part.kind === "array-list");
  const sink: ScriptSink = { kind: "variable", name: found.name, isArray };
  return { kind: "derived", expanded, isNamedInPlace: false, sink } as const;
}

/**
 * The assignments of a command whose values are command lines, by word, and the line it writes
 * to a GitHub Actions environment file (`written`, env-file-writes.ts).
 */
function commandLineAssignments(
  command: ShellCommand,
  written: ShellAssignment | undefined,
): Map<ShellWord, ShellAssignment> {
  const read = [
    ...shellAssignments(command),
    ...argumentAssignments(command).filter(holdsCommandLine),
    ...(written === undefined ? [] : [written]),
  ];
  return new Map(read.map((assignment) => [assignment.word, assignment]));
}

/**
 * The words that `eval` reads as one script, when the program of a command is `eval`: bash
 * joins them with spaces after expansion and quote removal and parses that text again.
 */
function evalWords(script: ScriptText, words: readonly LexedWord[], command: ShellCommand) {
  const program = commandRoles(command).program;
  if (program === undefined || command[program]?.value !== EVAL) {
    return undefined;
  }
  const first = command[program + 1]?.value === END_OF_OPTIONS ? program + 2 : program + 1;
  const held = command.slice(first);
  const expanded = joinedWords(script.text, words.slice(first));
  const joined = { kind: "derived", expanded, isNamedInPlace: false, sink: RUN } as const;
  return held.map(
    (word, index): HoldingWord => (index === held.length - 1 ? { word, script: joined } : { word }),
  );
}

/**
 * The words of a simple command whose whole text is read as a script, and those scripts;
 * `written` is the value the command writes to an environment file, which the reader found.
 */
export function holdingWords(
  script: ScriptText,
  words: readonly LexedWord[],
  command: ShellCommand,
  written?: ShellAssignment,
): HoldingWord[] {
  const evaluated = evalWords(script, words, command);
  if (evaluated !== undefined) {
    return evaluated;
  }
  // The shell runs a program word as the name of a program, however it is quoted.
  const program = commandRoles(command).program;
  // `FLAGS=x sh -c …` and `env FLAGS=x sh -c …` start the shell as `sh -c …` does.
  const shell = program === undefined ? undefined : shellScript(command.slice(program));
  const assignments = commandLineAssignments(command, written);
  // What `echo` or `printf` writes, and the arguments of a program that runs none of them
  // (`grep -r "openapi-typescript a.yaml" docs`), are text, not command lines (round 21): a
  // writer's text that reaches a shell is read where it goes (data-flow.ts).
  const isData = program !== undefined && takesTextArguments(command, program);
  const placeholderArgs = placeholderArgumentsOf(command.map((found) => found.value));
  return words.flatMap((word, index): HoldingWord[] => {
    const bridged = command[index] as ShellWord;
    const assignment = assignments.get(bridged);
    if (assignment !== undefined) {
      return [{ word: bridged, script: assignmentScript(script, word, assignment) }];
    }
    const isLine = !isData && isQuotedCommandLine(script.text, word, bridged.value);
    if (bridged !== shell && (index === program || !isLine)) {
      return [];
    }
    const expanded = expandedParts(script.text, word.parts, word.span.start);
    // A quoted command line may run in some layer (`concurrently "a && b"`), or not at all.
    const sink = bridged === shell ? RUN : undefined;
    const held = { kind: "derived", expanded, isNamedInPlace: false, sink } as const;
    return [{ word: bridged, script: { ...held, placeholderArgs } }];
  });
}

/**
 * The scripts in the words of a simple command, in the order of its words. The shell evaluates
 * the expansions of a word before a shell that reads the word as a script runs it, so they come
 * first, and are holes in that script.
 */
export function nestedScripts(
  script: ScriptText,
  words: readonly LexedWord[],
  command: ShellCommand,
  written?: ShellAssignment,
): NestedScript[] {
  const code = inlineCode(command)?.code;
  const holders = holdingWords(script, words, command, written);
  const holding = new Map(holders.map((holder) => [holder.word, holder]));
  return words.flatMap((word, index) => {
    const bridged = command[index] as ShellWord;
    const held = holding.get(bridged);
    const outside = expansionScripts(script, word.parts);
    // The code of `python3 -c "…"` is no script, but the shell expands its words first.
    const inside = held?.script;
    return inside === undefined || bridged === code ? outside : [...outside, inside];
  });
}

/** The variable that holds a derived script. */
export function heldNames({ sink }: DerivedScript): string[] {
  // An array's list is expanded by the first shell as it is assigned: its words are read as
  // they are written, and its values joined (`"${a[*]}"`) are data of their own.
  return sink?.kind === "variable" && sink.isArray !== true ? [sink.name] : [];
}
