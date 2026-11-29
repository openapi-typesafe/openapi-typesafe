import { isScriptShell, passesThrough, readsScript } from "../heredoc-scripts.js";
import type { Command, Heredoc } from "../shell-parser/shell-ast.js";
import type { ShellCommand } from "../shell-word-parts.js";
import { type DerivedText, DerivedTextBuilder } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import type { NestedScript } from "./nested-scripts.js";

/**
 * The here-documents a shell runs as scripts: its own (`bash -e <<EOF`), and those of a `cat`
 * whose output a pipe gives it (`cat <<EOF | sh`). The shell that writes an unquoted body expands
 * it first, so `\$`, `` \` `` and `\\` lose their backslash and a `\` line break joins two
 * lines; a quoted delimiter (`<<'EOF'`) keeps the body as written.
 */

const BACKSLASH = "\\";
const UNESCAPED: ReadonlySet<string> = new Set([BACKSLASH, "`", "$", "\n"]);

/** The body of an unquoted here-document as the shell gives it on. */
function expandedBody(text: string, body: Span): DerivedText {
  const builder = new DerivedTextBuilder(text, body.start);
  let copied = body.start;
  for (let index = body.start; index < body.end - 1; index++) {
    if (text[index] === BACKSLASH && UNESCAPED.has(text[index + 1] as string)) {
      builder.copy(copied, index);
      copied = text[index + 1] === "\n" ? index + 2 : index + 1;
      index++;
    }
  }
  builder.copy(copied, body.end);
  return builder.build();
}

/** The script of one here-document with a body. */
function heredocScript(text: string, heredoc: Heredoc): NestedScript[] {
  const { body } = heredoc;
  if (body === undefined) {
    return [];
  }
  return heredoc.isQuoted
    ? [{ kind: "span", span: body }]
    : [{ kind: "derived", derived: expandedBody(text, body), isNamedInPlace: true }];
}

/** The here-documents of a command. */
const heredocsOf = (command: Command | undefined): Heredoc[] =>
  command !== undefined && "redirects" in command
    ? command.redirects.flatMap((redirect) => (redirect.heredoc ? [redirect.heredoc] : []))
    : [];

/** A command of a pipeline, and its words for the role tables when it is a simple command. */
export interface PipedCommand {
  readonly command: Command;
  readonly words: ShellCommand | undefined;
}

/** The here-documents that the command `current` of a pipeline runs as scripts. */
export function heredocScripts(
  text: string,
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
  ].flatMap((heredoc) => heredocScript(text, heredoc));
}
