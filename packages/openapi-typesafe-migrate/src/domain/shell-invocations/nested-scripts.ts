import { commandRoles } from "../command-roles.js";
import { inlineCode } from "../inline-code.js";
import {
  argumentAssignments,
  holdsCommandLine,
  type ShellAssignment,
  shellAssignments,
} from "../shell-assignments.js";
import { backquoteScript } from "../shell-lexer/backquote-scripts.js";
import type { ArrayListPart, LexedWord, SubstPart, WordPart } from "../shell-lexer/word-parts.js";
import { shellScript } from "../shell-scripts.js";
import type { ShellCommand, ShellWord } from "../shell-word-parts.js";
import type { DerivedText } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import { type ScriptText, unquotedParts } from "./script-text.js";

/**
 * The scripts inside the words of a simple command, which the InvocationFinder reads as scripts
 * of their own: a substitution's body, a backquote's script, the word of a parameter expansion
 * (`${GEN:-npx openapi-typescript}`), the `-c` word of a shell, a quoted command line, and the
 * value of an assignment that holds a command line. The code of `python3 -c '…'` is no script.
 */

/** A script in a word: tokens of the same text, a span to lex again, or a derived text. */
export type NestedScript =
  | { readonly kind: "part"; readonly part: SubstPart | ArrayListPart }
  | { readonly kind: "span"; readonly span: Span }
  | { readonly kind: "derived"; readonly derived: DerivedText; readonly isNamedInPlace: boolean };

/** A word whose text is read as a script of its own, and that script. */
export interface HoldingWord {
  readonly word: ShellWord;
  readonly script: NestedScript;
}

/** The body of `${NAME-word}`, `${NAME:=word}`, `${NAME:+word}`: the head before the word. */
const EXPANSION_HEAD_RE = /^[A-Za-z_]\w*:?[-=+]/;
/** A quoted word with one of these in it may be a command line (`concurrently "a && b"`). */
const COMMAND_LINE_RE = /[\s;&|()`]/;

/** The scripts of the expansions in some parts, in order. */
export function expansionScripts(script: ScriptText, parts: readonly WordPart[]): NestedScript[] {
  return parts.flatMap((part): NestedScript[] => {
    if (part.kind === "subst") {
      return [{ kind: "part", part }];
    }
    if (part.kind === "backquote") {
      const derived = backquoteScript(script.text, part);
      return [{ kind: "derived", derived, isNamedInPlace: true }];
    }
    if (part.kind === "double-quoted") {
      return expansionScripts(script, part.parts);
    }
    const body = part.kind === "param" ? script.text.slice(part.body.start, part.body.end) : "";
    const head = EXPANSION_HEAD_RE.exec(body)?.[0];
    if (part.kind !== "param" || head === undefined) {
      return [];
    }
    return [{ kind: "span", span: { start: part.body.start + head.length, end: part.body.end } }];
  });
}

/** Whether a word is one quoted string that holds a command line. */
function isQuotedCommandLine(word: LexedWord, value: string): boolean {
  const [part, ...rest] = word.parts;
  const isQuoted = part?.kind === "single-quoted" || part?.kind === "double-quoted";
  return isQuoted && part.isClosed && rest.length === 0 && COMMAND_LINE_RE.test(value);
}

/** The script that the value of an assignment holds. */
function assignmentScript(script: ScriptText, word: LexedWord, found: ShellAssignment) {
  const from = word.span.start + found.head;
  const derived = unquotedParts(script.text, word.parts, from);
  return { kind: "derived", derived, isNamedInPlace: false } as const;
}

/** The assignments of a command whose values are command lines, by word. */
function commandLineAssignments(command: ShellCommand): Map<ShellWord, ShellAssignment> {
  const read = [
    ...shellAssignments(command),
    ...argumentAssignments(command).filter(holdsCommandLine),
  ];
  return new Map(read.map((assignment) => [assignment.word, assignment]));
}

/** The words of a simple command whose whole text is read as a script, and those scripts. */
export function holdingWords(
  script: ScriptText,
  words: readonly LexedWord[],
  command: ShellCommand,
): HoldingWord[] {
  const shell = shellScript(command);
  const assignments = commandLineAssignments(command);
  // The shell runs a program word as the name of a program, however it is quoted.
  const program = commandRoles(command).program;
  return words.flatMap((word, index): HoldingWord[] => {
    const bridged = command[index] as ShellWord;
    const assignment = assignments.get(bridged);
    if (assignment !== undefined) {
      return [{ word: bridged, script: assignmentScript(script, word, assignment) }];
    }
    if (bridged !== shell && (index === program || !isQuotedCommandLine(word, bridged.value))) {
      return [];
    }
    const derived = unquotedParts(script.text, word.parts, word.span.start);
    return [{ word: bridged, script: { kind: "derived", derived, isNamedInPlace: false } }];
  });
}

/** The scripts in the words of a simple command, in the order of its words. */
export function nestedScripts(
  script: ScriptText,
  words: readonly LexedWord[],
  command: ShellCommand,
): NestedScript[] {
  const code = inlineCode(command)?.code;
  const holding = new Map(holdingWords(script, words, command).map((held) => [held.word, held]));
  return words.flatMap((word, index) => {
    const bridged = command[index] as ShellWord;
    const held = holding.get(bridged);
    if (bridged === code) {
      return [];
    }
    return held === undefined ? expansionScripts(script, word.parts) : [held.script];
  });
}
