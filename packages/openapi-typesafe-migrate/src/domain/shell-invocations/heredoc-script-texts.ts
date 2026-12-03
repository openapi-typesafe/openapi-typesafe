import { isScriptShell, passesThrough, readsScript } from "../heredoc-scripts.js";
import { lexHeredocBody } from "../shell-lexer/shell-lexer.js";
import type { Command, Heredoc } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { expansionScripts, type NestedScript } from "./nested-scripts.js";
import {
  derivedScript,
  expandedParts,
  holesWithin,
  placeOf,
  type ScriptSpan,
  type ScriptText,
} from "./script-text.js";

/**
 * The here-documents of a pipeline. The shell expands the body of an unquoted one for whatever
 * command reads it, `cat` too, so the scripts of its expansions run. A shell runs a body as a
 * script when it reads it itself (`bash -e <<EOF`) or a pipe gives it a `cat`'s output
 * (`cat <<EOF | sh`): it reads the body after that expansion, which takes the backslash off `\$`,
 * `` \` ``, `\\` and a `\` line break; a quoted delimiter (`<<'EOF'`) keeps the body as written.
 */

/** An unquoted here-document's body, lexed with the holes of its script. */
const lexedBody = (script: ScriptText, body: Span) =>
  lexHeredocBody(script.text, body, holesWithin(script, body));

/** The here-documents of a command. */
const heredocsOf = (command: Command | undefined): Heredoc[] =>
  command !== undefined && "redirects" in command
    ? command.redirects.flatMap((redirect) => (redirect.heredoc ? [redirect.heredoc] : []))
    : [];

/** The scripts of the expansions in the unquoted here-document bodies of a command. */
export function heredocExpansions(script: ScriptText, command: Command): NestedScript[] {
  return heredocsOf(command).flatMap(({ body, isQuoted }) => {
    if (body === undefined || isQuoted) {
      return [];
    }
    // The body has its own scan: the script of a substitution in it is read on that index.
    const { lexed, parts } = lexedBody(script, body);
    return expansionScripts(script, parts).map((nested) =>
      nested.kind === "part" ? { ...nested, lexed } : nested,
    );
  });
}

/** The script of one here-document with a body, as the shell that runs it reads it. */
function heredocScript(script: ScriptText, heredoc: Heredoc): NestedScript[] {
  const { body } = heredoc;
  if (body === undefined) {
    return [];
  }
  if (heredoc.isQuoted) {
    return [{ kind: "span", span: body }];
  }
  const expanded = expandedParts(script.text, lexedBody(script, body).parts, body.start);
  return [{ kind: "derived", expanded, isNamedInPlace: true }];
}

/** A command of a pipeline, and its words for the role tables when it is a simple command. */
export interface PipedCommand {
  readonly command: Command;
  readonly words: ShellCommand | undefined;
}

/** The here-documents that the command `current` of a pipeline runs as scripts. */
export function heredocScripts(
  script: ScriptText,
  current: PipedCommand,
  previous: PipedCommand | undefined,
): NestedScript[] {
  const own = current.words !== undefined && readsScript(current.words);
  const isPiped =
    previous?.words !== undefined &&
    current.words !== undefined &&
    isScriptShell(current.words) &&
    passesThrough(previous.words);
  return [
    ...(own ? heredocsOf(current.command) : []),
    ...(isPiped ? heredocsOf(previous?.command) : []),
  ].flatMap((heredoc) => heredocScript(script, heredoc));
}

/** A text that a command writes: where the here-document it writes is, and that text. */
export interface CommandOutput {
  readonly script: ScriptText;
  readonly body: Span;
  readonly text: ScriptSpan;
}

/** A nested script as a span of its own text, for the readers of unread text. */
function scriptSpanOf(script: ScriptText, nested: NestedScript): ScriptSpan | undefined {
  if (nested.kind === "span") {
    return { script, local: nested.span, span: placeOf(script, nested.span) };
  }
  if (nested.kind !== "derived") {
    return undefined;
  }
  const derived = derivedScript(script, nested.expanded, nested.isNamedInPlace);
  const local = { start: 0, end: derived.text.length };
  return { script: derived, local, span: placeOf(derived, local) };
}

/**
 * The here-documents that the last command of a pipeline writes unchanged (`cat <<EOF`), as the
 * shell writes them: the same text that a shell reading the pipe runs, so a substitution that
 * fills a script with it fills it with that text.
 */
export function heredocOutputs(script: ScriptText, last: PipedCommand): CommandOutput[] {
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

/** The first index of `outputs`, sorted by start, whose here-document starts at `start` on. */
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
 * The texts that fill scripts: for each filling expansion, the here-documents that commands in
 * it write, as the shell writes them, or else the expansion's own text. The expansion's text
 * holds a here-document as written, before the shell takes its backslashes off, so it is not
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
