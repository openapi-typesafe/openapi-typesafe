import { lexHeredocBody } from "../shell-lexer/shell-lexer.js";
import type { Command, Heredoc, Redirect } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { expansionScripts, type NestedScript } from "./nested-scripts.js";
import { expandedParts, holesWithin, type ScriptText } from "./script-text.js";
import {
  hereStringsAsScripts,
  hereStringsOf,
  passesInput,
  readsScriptInput,
} from "./second-shells.js";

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
export const heredocsOf = (command: Command | undefined): Heredoc[] =>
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
export function heredocScript(script: ScriptText, heredoc: Heredoc): NestedScript[] {
  const { body } = heredoc;
  if (body === undefined) {
    return [];
  }
  if (heredoc.isQuoted) {
    return [{ kind: "span", span: body, isShellScript: true }];
  }
  const expanded = expandedParts(script.text, lexedBody(script, body).parts, body.start);
  return [{ kind: "derived", expanded, isNamedInPlace: true, sink: { kind: "run" } }];
}

/** A command of a pipeline, and its words for the role tables when it is a simple command. */
export interface PipedCommand {
  readonly command: Command;
  readonly words: ShellCommand | undefined;
}

/** The commands of a pipeline as its readers see them: at least one, as in the parsed pipeline. */
export type PipedCommands = readonly [PipedCommand, ...PipedCommand[]];

/** Docker's `RUN <<EOF` runs the here-document, or gives it to the command after its options. */
const DOCKER_RUN = "RUN";
const OPTION_PREFIX = "-";

/**
 * Whether a command runs the here-document it reads as a script: a shell that runs its input
 * (second-shells.ts `readsScriptInput`: `bash -e`, `sudo sh`, `bash -s a b`), or Docker's
 * `RUN` with options only or with such a command after them (`RUN <<EOT bash`).
 */
function readsHeredocScript(words: ShellCommand): boolean {
  if (words[0]?.value !== DOCKER_RUN) {
    return readsScriptInput(words);
  }
  const after = words.slice(1);
  const command = after.slice(after.findIndex((word) => !word.value.startsWith(OPTION_PREFIX)));
  return after.every((word) => word.value.startsWith(OPTION_PREFIX)) || readsScriptInput(command);
}

/** The redirections of a command. */
export const redirectsOf = (command: Command | undefined): readonly Redirect[] =>
  command !== undefined && "redirects" in command ? command.redirects : [];

/** Whether a command reads a here-document or a here-string, and not the pipe. */
export const readsOwnInput = (command: Command | undefined): boolean =>
  heredocsOf(command).length > 0 || hereStringsOf(redirectsOf(command)).length > 0;

/** Whether a command writes its here-documents and here-strings as they are (`cat`, `tee`). */
export const writesInput = (piped: PipedCommand): boolean =>
  piped.words !== undefined && passesInput(piped.words, false) && readsOwnInput(piped.command);

/**
 * The here-documents that the command `current` of a pipeline runs as scripts, and the
 * here-strings that a `cat` or `tee` before it writes (`cat <<< "npx …" | sh`).
 */
export function heredocScripts(
  script: ScriptText,
  current: PipedCommand,
  previous: PipedCommand | undefined,
): NestedScript[] {
  const own = current.words !== undefined && readsHeredocScript(current.words);
  const isPiped =
    previous !== undefined &&
    current.words !== undefined &&
    readsScriptInput(current.words) &&
    writesInput(previous);
  const heredocs = [
    ...(own ? heredocsOf(current.command) : []),
    ...(isPiped ? heredocsOf(previous?.command) : []),
  ];
  const strings = isPiped ? hereStringsAsScripts(script, redirectsOf(previous?.command)) : [];
  return [...heredocs.flatMap((heredoc) => heredocScript(script, heredoc)), ...strings];
}
