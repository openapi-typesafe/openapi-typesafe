import { logicalLineEnd } from "./make-line-text.js";
import { type ShellCommand, shellCommandsAt } from "./shell-words.js";

/**
 * Make and just run each logical line of a recipe in a shell of its own (a `\` at the end of a
 * line continues it), so a quote, a backquote or a `$(` that one line leaves open ends with that
 * line. Reading the whole text as one script let `echo don't` hide every command after it.
 */
export function recipeLineCommands(text: string): ShellCommand[] {
  const commands: ShellCommand[] = [];
  for (let start = 0; start < text.length; ) {
    const end = logicalLineEnd(text, start, text.length);
    commands.push(...shellCommandsAt(text.slice(start, end), start));
    start = end + 1;
  }
  return commands;
}
