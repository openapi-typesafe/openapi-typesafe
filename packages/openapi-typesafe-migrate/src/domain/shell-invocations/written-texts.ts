import { commandRoles } from "../command-roles.js";
import { isScriptShell, passesThrough } from "../heredoc-scripts.js";
import type { LexedWord } from "../shell-lexer/word-parts.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { heredocScript, heredocsOf, type PipedCommand } from "./heredoc-script-texts.js";
import type { NestedScript } from "./nested-scripts.js";
import {
  derivedScript,
  type ExpandedText,
  expandedParts,
  joinedWords,
  placeOf,
  type ScriptSpan,
  type ScriptText,
} from "./script-text.js";

/**
 * The texts that commands write, which fill a script that a second shell reads (ADR-048): a
 * substitution given to `eval`, `sh -c` or a variable that `eval` reads later, or a pipe into a
 * shell. `cat <<EOF` writes its here-document as the shell writes it (`heredocScript`); `echo`
 * and `printf '%s '` write the values of their words after the first shell's quote removal, so
 * a `$` that quotes kept literal is an expansion of the second shell, and the expansions of the
 * first shell are holes. The policy decides these texts as it decides unread text: a step for
 * each word that names an old package, since the tool does not know the values that fill them.
 */

/** A text that a command writes: where the words or here-document it writes are, and the text. */
export interface CommandOutput {
  readonly script: ScriptText;
  readonly body: Span;
  readonly text: ScriptSpan;
}

const ECHO = "echo";
const PRINTF = "printf";
/** The options of bash's `echo`; `-e` escapes the tool does not model are read as written. */
const ECHO_OPTIONS_RE = /^-[neE]+$/;
/** A printf format that writes each argument with blanks or line breaks after it. */
const PLAIN_FORMAT_RE = /^%s(?:[ \t]|\\[nt])*$/;
const LINE_FORMAT_RE = /\\n/;

/** A nested script as a span of its own text, for the readers of unread text. */
function scriptSpanOf(script: ScriptText, nested: NestedScript): ScriptSpan | undefined {
  if (nested.kind === "span") {
    return { script, local: nested.span, span: placeOf(script, nested.span) };
  }
  return nested.kind === "derived"
    ? derivedSpan(script, nested.expanded, nested.isNamedInPlace)
    : undefined;
}

/** A text derived from `script` as a span of its own. */
function derivedSpan(script: ScriptText, expanded: ExpandedText, isNamedInPlace: boolean) {
  const derived = derivedScript(script, expanded, isNamedInPlace);
  const local = { start: 0, end: derived.text.length };
  return { script: derived, local, span: placeOf(derived, local) };
}

/** The here-documents that `cat` writes unchanged, as the shell writes them. */
function heredocOutputs(script: ScriptText, last: PipedCommand): CommandOutput[] {
  if (last.words === undefined || !passesThrough(last.words)) {
    return [];
  }
  return heredocsOf(last.command).flatMap((heredoc) => {
    const [nested] = heredocScript(script, heredoc);
    const text = nested === undefined ? undefined : scriptSpanOf(script, nested);
    return text === undefined || heredoc.body === undefined
      ? []
      : [{ script, body: heredoc.body, text }];
  });
}

/** A text that some words write, and the span of those words. */
interface Written {
  readonly span: Span;
  readonly expanded: ExpandedText;
}

/** The text that some words write joined by spaces, as `echo` and `eval` join them. */
function joined(script: ScriptText, words: readonly LexedWord[]): Written[] {
  const [first, last] = [words[0], words.at(-1)];
  return first === undefined || last === undefined
    ? []
    : [
        {
          span: { start: first.span.start, end: last.span.end },
          expanded: joinedWords(script.text, words),
        },
      ];
}

/** The words that `echo` writes, after its options. */
function echoWords(words: ShellCommand, lexed: readonly LexedWord[], program: number) {
  let first = program + 1;
  while (first < words.length && ECHO_OPTIONS_RE.test(words[first]?.value ?? "")) {
    first++;
  }
  return lexed.slice(first);
}

/** The value of each word as a text of its own, as `printf '%s\n'` writes each on a line. */
const eachWord = (script: ScriptText, words: readonly LexedWord[]): Written[] =>
  words.map((word) => ({
    span: word.span,
    expanded: expandedParts(script.text, word.parts, word.span.start),
  }));

/**
 * The texts that `printf` writes: each argument as a line for a `%s\n` format, the arguments
 * joined for a `%s ` format. A format the tool does not model is unread: the format and each
 * argument are texts of their own, so a word that may name an old package in any of them gets
 * a step, never silence; escapes in such a format are read as written.
 */
function printfTexts(
  script: ScriptText,
  words: ShellCommand,
  lexed: readonly LexedWord[],
  program: number,
): Written[] {
  const format = words[program + 1]?.value ?? "";
  if (!PLAIN_FORMAT_RE.test(format)) {
    return eachWord(script, lexed.slice(program + 1));
  }
  const values = lexed.slice(program + 2);
  return LINE_FORMAT_RE.test(format) ? eachWord(script, values) : joined(script, values);
}

/** The texts that `echo` or `printf` writes. */
function writtenTexts(script: ScriptText, piped: PipedCommand): CommandOutput[] {
  const { command, words } = piped;
  const program = words === undefined ? undefined : commandRoles(words).program;
  if (command.kind !== "simple" || words === undefined || program === undefined) {
    return [];
  }
  const name = words[program]?.value;
  const written =
    name === ECHO
      ? joined(script, echoWords(words, command.words, program))
      : name === PRINTF
        ? printfTexts(script, words, command.words, program)
        : [];
  return written.map(({ span, expanded }) => ({
    script,
    body: span,
    text: derivedSpan(script, expanded, false),
  }));
}

/**
 * The texts that the commands of a pipeline write: its last command's, which a substitution
 * that holds it fills a script with, and the texts that `echo` or `printf` pipes into a shell
 * (`echo … | sh`), which fill that shell's script. `cat <<EOF | sh` is read as a script.
 */
export function pipelineTexts(
  script: ScriptText,
  commands: readonly PipedCommand[],
): { readonly outputs: CommandOutput[]; readonly piped: ScriptSpan[] } {
  const piped = commands.flatMap((current, index) => {
    const previous = commands[index - 1];
    const isShell = current.words !== undefined && isScriptShell(current.words);
    return previous === undefined || !isShell ? [] : writtenTexts(script, previous);
  });
  const last = commands.at(-1);
  const outputs =
    last === undefined ? [] : [...heredocOutputs(script, last), ...writtenTexts(script, last)];
  return { outputs, piped: piped.map((output) => output.text) };
}

/** The first index of `outputs`, sorted by start, whose words start at `start` on. */
function firstFrom(outputs: readonly CommandOutput[], start: number): number {
  let [low, high] = [0, outputs.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((outputs[middle] as CommandOutput).body.start < start) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/**
 * The texts that fill scripts: for each filling expansion, the texts that commands in it write,
 * or else the expansion's own text. The expansion's text holds a here-document as written,
 * before the shell takes its backslashes off, and words before quote removal, so it is not
 * read where the written text is; the visitor reads the other commands in it.
 */
export function filledTexts(
  filled: readonly ScriptSpan[],
  outputs: readonly CommandOutput[],
): ScriptSpan[] {
  const sorted = [...outputs].sort((left, right) => left.body.start - right.body.start);
  return filled.flatMap((hole) => {
    const inside: ScriptSpan[] = [];
    for (let index = firstFrom(sorted, hole.local.start); index < sorted.length; index++) {
      const output = sorted[index] as CommandOutput;
      if (output.body.start >= hole.local.end) {
        break;
      }
      if (output.script === hole.script && output.body.end <= hole.local.end) {
        inside.push(output.text);
      }
    }
    return inside.length > 0 ? inside : [hole];
  });
}
