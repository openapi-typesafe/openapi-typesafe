import type { TextRange } from "../make-line-text.js";
import { type EmbeddedScript, EmbeddedScriptBuilder } from "../source/embedded-script.js";
import { appendMakeText, type MakeText } from "./make-text.js";

/**
 * The recipes of a Makefile as the shell gets them (GNU make 4.4, job.c `construct_command_argv`
 * and `new_job`). Each recipe line loses its tab and the prefix characters `@`, `-` and `+` with
 * the blanks among them; a `\` and line break stay, and one tab after them goes; each `$$` is a
 * `$`, and each reference a Hole. Each logical line runs in a shell of its own, unless
 * `.ONESHELL` is set: then one shell reads the whole recipe, and with a POSIX shell the prefix
 * characters of its other lines go too.
 */

const RECIPE_PREFIX = "\t";
const LINE_BREAK = "\n";
const PREFIX_CHARACTERS: ReadonlySet<string> = new Set(["@", "-", "+", " ", "\t"]);

/** How make runs the recipes of a Makefile. */
export interface RecipeMode {
  /** Whether `.ONESHELL` is a target: one shell reads a whole recipe. */
  readonly isOneShell: boolean;
}

/** Where the text of a recipe line starts after its tab and prefix characters. */
function commandStart(text: string, range: TextRange): number {
  let at = text[range.start] === RECIPE_PREFIX ? range.start + 1 : range.start;
  while (at < range.end && PREFIX_CHARACTERS.has(text[at] as string)) {
    at++;
  }
  return at;
}

/**
 * Appends one recipe line from `from`: each physical line of it as make keeps it, and after a
 * line break that a `\` continues, the one tab that starts the next line goes.
 */
function appendLine(builder: EmbeddedScriptBuilder, make: MakeText, from: number, end: number) {
  const { text } = make;
  let at = from;
  for (let lineBreak = text.indexOf(LINE_BREAK, at); lineBreak !== -1 && lineBreak < end; ) {
    appendMakeText(builder, make, { start: at, end: lineBreak + 1 });
    at = text[lineBreak + 1] === RECIPE_PREFIX ? lineBreak + 2 : lineBreak + 1;
    lineBreak = text.indexOf(LINE_BREAK, at);
  }
  appendMakeText(builder, make, { start: at, end });
}

/** The script of one recipe line, as the shell that runs it gets it. */
export function recipeLineScript(make: MakeText, range: TextRange): EmbeddedScript {
  const start = commandStart(make.text, range);
  const builder = new EmbeddedScriptBuilder(make.text, start, make.holes);
  appendLine(builder, make, start, range.end);
  return builder.build("line");
}

/** The script of one recipe: its lines joined by the line breaks that end them. */
export function recipeScript(
  make: MakeText,
  recipes: readonly TextRange[],
  mode: RecipeMode,
): EmbeddedScript {
  const { text } = make;
  const builder = new EmbeddedScriptBuilder(text, recipes[0]?.start ?? 0, make.holes);
  recipes.forEach((range, index) => {
    if (index > 0) {
      const previous = recipes[index - 1] as TextRange;
      builder.copy(previous.end, previous.end + 1);
    }
    appendLine(builder, make, commandStart(text, range), range.end);
  });
  return builder.build(mode.isOneShell ? "whole" : "line");
}
