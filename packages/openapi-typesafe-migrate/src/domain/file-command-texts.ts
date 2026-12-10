/**
 * The shell texts of the files that run commands without a config parser (ADR-048, eighteenth
 * review): the recipes of a Makefile, the recipe bodies of a justfile, and the `RUN`, `CMD` and
 * `ENTRYPOINT` instructions of a Dockerfile. Each text keeps its line breaks and its `\` line
 * continuations, so the shared command reader joins a continued command as the shell does and a
 * command's line in the file is its line in the text, counted from where the text starts.
 */

import { GENERATOR_COMMAND } from "./package-names.js";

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
/** A `RUN` whose command is a heredoc: its delimiter, and the program after it, if any. */
const HEREDOC_RUN_RE = /^[ \t]*RUN[ \t]+(?:--\S+[ \t]+)*<<(-?)["']?([A-Za-z_][\w-]*)["']?(.*)/i;
/** The shells that run a heredoc as their script. */
const HEREDOC_SHELLS: ReadonlySet<string> = new Set(["sh", "bash", "/bin/sh", "/bin/bash"]);
const LEADING_TABS_RE = /^\t+/;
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

/**
 * The recipe lines of a Makefile, with `$(MAKE)` read as make and the target variable (`$@`)
 * read as the rule's target: `openapi-typescript:` with `npx $@ a.yaml` runs the old name
 * (fix round of the twenty-fourth review). With several targets, `$@` is each in turn, so it is
 * read as the first target that holds the old name, which may run.
 */
export function makefileRecipeTexts(text: string): CommandText[] {
  const found = continuedTexts(
    text,
    (line) => line.startsWith(RECIPE_PREFIX),
    (line) => line.replace(LINE_PREFIX_RE, "").replace(MAKE_VARIABLE_RE, MAKE),
  );
  const headers = oldTargetHeaders(text);
  let next = 0;
  let target: string | undefined;
  return found.map((recipe) => {
    for (; next < headers.length && (headers[next]?.start ?? 0) < recipe.offset; next += 1) {
      target = headers[next]?.target;
    }
    return withTarget(recipe, target);
  });
}

/** A rule's header line: its targets before a `:` that does not start an assignment. */
const RULE_HEADER_RE = /^([^\s#:=][^:=]*):(?!:*=)/;
/** The target variable of a recipe: `$@`, `$(@)`, `${@}`. */
const TARGET_VARIABLE_RE = /\$(?:@|\(@\)|\{@\})/g;
const OLD_TARGET_RE = new RegExp(`(?:^|/)${GENERATOR_COMMAND}(?![\\w-])`);
const TARGET_SEPARATOR_RE = /\s+/;
const COMMENT_MARK = "#";

/** Whether a line may start or end a rule: no recipe line, blank line or comment line. */
const isRuleLine = (line: string): boolean =>
  !line.startsWith(RECIPE_PREFIX) &&
  line.trim() !== "" &&
  !line.trimStart().startsWith(COMMENT_MARK);

/**
 * Each line that starts a rule or ends one, in order, with the first of the rule's targets that
 * holds the old name, if any: `$@` in its recipes may be that target. One pass over the lines.
 */
function oldTargetHeaders(text: string): { start: number; target: string | undefined }[] {
  return linesOf(text)
    .filter(({ line }) => isRuleLine(line))
    .map(({ start, line }) => {
      const targets = RULE_HEADER_RE.exec(line)?.[1]?.split(TARGET_SEPARATOR_RE) ?? [];
      return { start, target: targets.find((target) => OLD_TARGET_RE.test(target)) };
    });
}

/** A recipe text with its target variable read as the target, where one is known. */
const withTarget = (found: CommandText, target: string | undefined): CommandText =>
  target === undefined
    ? found
    : { offset: found.offset, text: found.text.replace(TARGET_VARIABLE_RE, target) };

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
    return execWordsLine(words);
  } catch {
    // Not JSON: Docker runs such a text in a shell, as a shell form.
    return undefined;
  }
}

/** A word in single quotes, as the shell reads it back. */
const quoted = (word: string): string =>
  `${SINGLE_QUOTE}${word.replaceAll(SINGLE_QUOTE, `'\\''`)}${SINGLE_QUOTE}`;

/** The words of an exec form (a Dockerfile JSON array, a Compose list) as one shell line. */
export const execWordsLine = (words: readonly string[]): string =>
  words.map((word) => quoted(word)).join(" ");

/** The command of a Dockerfile instruction: its shell form, or its exec form's words. */
function instructionText(line: string): string {
  const rest = line.replace(DOCKERFILE_COMMAND_RE, "");
  const trimmed = rest.trim();
  return EXEC_FORM_RE.test(trimmed) ? (execFormLine(trimmed) ?? rest) : rest;
}

/**
 * The bodies of the heredocs of `RUN` instructions that a shell runs (ADR-048, nineteenth
 * review): `RUN <<EOF` alone, or with a shell after it (`RUN <<EOF bash`), runs the lines up to
 * the line that is the delimiter. A heredoc that another program reads (`RUN python3 <<EOF`) is
 * its input, not shell text.
 */
function heredocBodies(text: string): CommandText[] {
  const found: CommandText[] = [];
  const lines = linesOf(text);
  for (let at = 0; at < lines.length; at += 1) {
    const match = HEREDOC_RUN_RE.exec(lines[at]?.line ?? "");
    const program = match?.[3]?.trim() ?? "";
    if (match === null || !(program === "" || HEREDOC_SHELLS.has(program))) {
      continue;
    }
    const delimiter = match[2] as string;
    // `<<-` takes the leading tabs off each line, the delimiter's too.
    const bare = (line: string) => (match[1] === "" ? line : line.replace(LEADING_TABS_RE, ""));
    let end = at + 1;
    while (end < lines.length && bare(lines[end]?.line ?? "") !== delimiter) {
      end += 1;
    }
    const body = lines.slice(at + 1, end);
    const start = body[0]?.start;
    if (start !== undefined) {
      found.push({ offset: start, text: body.map(({ line }) => line).join(NEWLINE) });
    }
    at = end;
  }
  return found;
}

/** The commands of the `RUN`, `CMD` and `ENTRYPOINT` instructions of a Dockerfile. */
export const dockerfileCommandTexts = (text: string): CommandText[] => [
  ...continuedTexts(text, (line) => DOCKERFILE_COMMAND_RE.test(line), instructionText),
  ...heredocBodies(text),
];
