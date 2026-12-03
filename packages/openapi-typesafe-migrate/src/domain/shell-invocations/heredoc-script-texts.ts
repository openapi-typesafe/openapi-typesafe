import { isScriptShell, passesThrough, readsScript } from "../heredoc-scripts.js";
import { lexHeredocBody } from "../shell-lexer/shell-lexer.js";
import type { Command, Heredoc } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import type { Span } from "../source/span.js";
import { expansionScripts, type NestedScript } from "./nested-scripts.js";
import { expandedParts, holesWithin, type ScriptText } from "./script-text.js";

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
    return [{ kind: "span", span: body }];
  }
  const expanded = expandedParts(script.text, lexedBody(script, body).parts, body.start);
  return [{ kind: "derived", expanded, isNamedInPlace: true, sink: { kind: "run" } }];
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
