/**
 * The shell texts of the files that run commands without a config parser (ADR-048, eighteenth
 * review): the recipes of a Makefile, the recipe bodies of a justfile, and the `RUN`, `CMD` and
 * `ENTRYPOINT` instructions of a Dockerfile. Each text keeps its line breaks and its `\` line
 * continuations, so the shared command reader joins a continued command as the shell does and a
 * command's line in the file is its line in the text, counted from where the text starts.
 */

/** A shell text of a file: where it starts in the file, and the text. */
export interface CommandText {
  readonly offset: number;
  readonly text: string;
}

const NEWLINE = "\n";
const CONTINUATION = "\\";
const RECIPE_PREFIX = "\t";
/** The prefixes of a recipe line that make or just reads itself: `@`, `-`, `+`. */
const LINE_PREFIX_RE = /^[ \t]*[@+-]*/;
/** A justfile line that starts a recipe body: indented. */
const INDENTED_RE = /^[ \t]+\S/;
/** The make variable that runs make: `$(MAKE)`, `${MAKE}`. */
const MAKE_VARIABLE_RE = /\$[({]MAKE[)}]/g;
const MAKE = "make";
/** A Dockerfile instruction that runs a shell command, and its text. */
const DOCKERFILE_COMMAND_RE = /^[ \t]*(?:RUN|CMD|ENTRYPOINT)[ \t]+(?:--\S+[ \t]+)*/i;
const EXEC_FORM_RE = /^\[.*\]$/s;
const SINGLE_QUOTE = "'";

/** The lines of a text, each with where it starts. */
function linesOf(text: string): { start: number; line: string }[] {
  const lines: { start: number; line: string }[] = [];
  let start = 0;
  for (const line of text.split(NEWLINE)) {
    lines.push({ start, line });
    start += line.length + NEWLINE.length;
  }
  return lines;
}

/** Whether a line goes on in the next: it ends in an unescaped `\`. */
const continues = (line: string): boolean => line.trimEnd().endsWith(CONTINUATION);

/**
 * The texts of the lines that `isFirst` starts, each with the lines that continue it, with the
 * prefixes of its first line (`@`, `-`, `+`, an instruction) taken off by `strip`.
 */
function continuedTexts(
  text: string,
  isFirst: (line: string) => boolean,
  strip: (line: string) => string,
): CommandText[] {
  const found: CommandText[] = [];
  const lines = linesOf(text);
  for (let at = 0; at < lines.length; at += 1) {
    const { start, line } = lines[at] as { start: number; line: string };
    if (!isFirst(line)) {
      continue;
    }
    const parts = [strip(line)];
    while (continues(lines[at]?.line ?? "") && at + 1 < lines.length) {
      at += 1;
      parts.push(lines[at]?.line ?? "");
    }
    found.push({ offset: start, text: parts.join(NEWLINE) });
  }
  return found;
}

/** The recipe lines of a Makefile, with `$(MAKE)` read as make. */
export const makefileRecipeTexts = (text: string): CommandText[] =>
  continuedTexts(
    text,
    (line) => line.startsWith(RECIPE_PREFIX),
    (line) => line.replace(LINE_PREFIX_RE, "").replace(MAKE_VARIABLE_RE, MAKE),
  );

/** The recipe body lines of a justfile: its indented lines. */
export const justfileRecipeTexts = (text: string): CommandText[] =>
  continuedTexts(
    text,
    (line) => INDENTED_RE.test(line),
    (line) => line.replace(LINE_PREFIX_RE, ""),
  );

/** The words of an exec form (`["make", "gen"]`) as one shell line, or undefined. */
function execFormLine(form: string): string | undefined {
  try {
    const words: unknown = JSON.parse(form);
    if (!Array.isArray(words) || !words.every((word) => typeof word === "string")) {
      return undefined;
    }
    return words.map((word: string) => quoted(word)).join(" ");
  } catch {
    // Not JSON: Docker runs such a text in a shell, as a shell form.
    return undefined;
  }
}

/** A word in single quotes, as the shell reads it back. */
const quoted = (word: string): string =>
  `${SINGLE_QUOTE}${word.replaceAll(SINGLE_QUOTE, `'\\''`)}${SINGLE_QUOTE}`;

/** The command of a Dockerfile instruction: its shell form, or its exec form's words. */
function instructionText(line: string): string {
  const rest = line.replace(DOCKERFILE_COMMAND_RE, "");
  const trimmed = rest.trim();
  return EXEC_FORM_RE.test(trimmed) ? (execFormLine(trimmed) ?? rest) : rest;
}

/** The commands of the `RUN`, `CMD` and `ENTRYPOINT` instructions of a Dockerfile. */
export const dockerfileCommandTexts = (text: string): CommandText[] =>
  continuedTexts(text, (line) => DOCKERFILE_COMMAND_RE.test(line), instructionText);
