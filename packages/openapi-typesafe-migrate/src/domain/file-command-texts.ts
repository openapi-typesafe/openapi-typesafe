/**
 * The shell texts of the files that run commands without a config parser (ADR-048, eighteenth
 * review): the recipes of a Makefile, the recipe bodies of a justfile, and the `RUN`, `CMD` and
 * `ENTRYPOINT` instructions of a Dockerfile. Each text keeps its line breaks and its `\` line
 * continuations, so the shared command reader joins a continued command as the shell does and a
 * command's line in the file is its line in the text, counted from where the text starts.
 */

import { interpolationsOf } from "./just-expressions.js";
import { automaticVariableReader, inlineRecipes } from "./make-automatic-variables.js";
import type { Span } from "./source/span.js";

/** A shell text of a file: where it starts in the file, and the text. */
export interface CommandText {
  readonly offset: number;
  readonly text: string;
  /** The spans that just fills before the shell reads the text (`{{ flags }}`). */
  readonly holes?: readonly Span[];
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
 * The recipe lines of a Makefile, with `$(MAKE)` read as make and the automatic variables read
 * as the rule's names (make-automatic-variables.ts): `openapi-typescript:` with `npx $@ a.yaml`
 * runs the old name (fix round of the twenty-fourth review, round 23 for `$<`, `$^`, `$*`).
 */
export function makefileRecipeTexts(text: string): CommandText[] {
  const found = continuedTexts(
    text,
    (line) => line.startsWith(RECIPE_PREFIX),
    (line) => line.replace(LINE_PREFIX_RE, "").replace(MAKE_VARIABLE_RE, MAKE),
  );
  const read = automaticVariableReader(text);
  const recipes = [...found, ...inlineRecipes(text)].sort((a, b) => a.offset - b.offset);
  return recipes.map((recipe) => ({
    offset: recipe.offset,
    text: read(recipe.offset, recipe.text),
  }));
}

/** The start of a `$(shell …)` call, with either kind of parenthesis. */
const SHELL_CALL_RE = /\$([({])shell[ \t]/g;
const CLOSERS: Readonly<Record<string, string>> = { "(": ")", "{": "}" };
/** A `!=` assignment: the shell command after it is its value. */
const SHELL_ASSIGNMENT_RE = /^[ \t]*(?:(?:override|export)[ \t]+)*[^\s:#=!]+[ \t]*!=[ \t]*/;

/**
 * The closer of each opener of a text, in one pass: make counts the parentheses of a call's
 * kind, not quotes, so a call inside another costs no second scan.
 */
function closersOf(text: string): Map<number, number> {
  const open = new Map<string, number[]>(Object.keys(CLOSERS).map((key) => [key, []]));
  const openerOf = new Map(Object.entries(CLOSERS).map(([opener, closer]) => [closer, opener]));
  const closed = new Map<number, number>();
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at] as string;
    const opener = openerOf.get(char);
    if (open.has(char)) {
      open.get(char)?.push(at);
    } else if (opener !== undefined) {
      closed.set(open.get(opener)?.pop() ?? -1, at);
    }
  }
  return closed;
}

/**
 * The shell texts of a Makefile outside its recipes (round 23): the argument of each
 * `$(shell …)` call and the command of each `!=` assignment, which make runs in a shell and
 * whose output may run as a value. A call inside another is read in the outer text too.
 */
export function makefileShellTexts(text: string): CommandText[] {
  const matches = [...text.matchAll(SHELL_CALL_RE)];
  const closers = matches.length === 0 ? new Map<number, number>() : closersOf(text);
  let outerEnd = -1;
  // A call inside another is read in the outer text, so nested calls cost the text once.
  const calls = matches.flatMap((match) => {
    const start = match.index + match[0].length;
    const end = closers.get(match.index + 1) ?? text.length;
    if (match.index < outerEnd) {
      return [];
    }
    outerEnd = end;
    return [{ offset: start, text: text.slice(start, end) }];
  });
  const assigned = linesOf(text).flatMap(({ start, line }) => {
    const head = SHELL_ASSIGNMENT_RE.exec(line)?.[0];
    return head === undefined
      ? []
      : [{ offset: start + head.length, text: line.slice(head.length) }];
  });
  return [...calls, ...assigned];
}

/** The recipe body lines of a justfile: its indented lines. */
export const justfileRecipeTexts = (text: string): CommandText[] =>
  continuedTexts(
    text,
    (line) => INDENTED_RE.test(line),
    (line) => line.replace(LINE_PREFIX_RE, ""),
  ).map((one) => ({ ...one, holes: interpolationsOf(one.text) }));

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
