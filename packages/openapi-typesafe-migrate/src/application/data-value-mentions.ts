import { isApiDescription } from "../domain/api-descriptions.js";
import { isPlatformLabel } from "../domain/platform-labels.js";
import { isInSpans, printedHeredocSpans } from "../domain/shell-invocations/printed-heredocs.js";
import { textArgumentSpans } from "../domain/shell-invocations/text-arguments.js";
import { lexShell } from "../domain/shell-lexer/shell-lexer.js";
import type { Span } from "../domain/source/span.js";
import { commandArrayLine } from "./command-arrays.js";
import { hasCommandPlace, hasCommandShape } from "./command-places.js";
import { dataStrings, decodedStrings } from "./decoded-strings.js";
import { isStructuredFile } from "./non-run-files.js";
import { namesOldName, withoutUrls } from "./old-name-words.js";
import type { DocumentReaders } from "./ports.js";
import { isCiConfigFile } from "./project-file-names.js";

/**
 * The mentions of the old generator that only a data file's parsed values show (ADR-048, "Fail
 * closed", stage (b)): a command split into list items, a string whose escapes hide the name, a
 * package.json script, and the values whose shell only prints the name.
 */

/** A data file as these readers see it: its path, its final text, and how the plan reads it. */
export interface DataFile {
  readonly path: string;
  readonly text: string;
  /** Whether a shell runs the file or a part of it (shell-run-files.ts). */
  readonly isRun: boolean;
  /** Whether an API description of the project reaches the file by `$ref`. */
  readonly isApiPart: boolean;
  /** Whether the project's CI configs make the file one of theirs (yaml-reach.ts). */
  readonly isCiKind: boolean;
}

/** The 1-based line of an offset of the file's text. */
export type LineAt = (offset: number) => number;

/**
 * Whether no step covers a line of the file. A covered line is accounted whatever its words do,
 * so the readers below skip the shell reading of values whose lines are all covered: that keeps
 * the accounting's work apart from the size of what the migration already gave steps for.
 */
export type IsOpenLine = (line: number) => boolean;

const NEWLINE = "\n";
const BLOCK_INDICATORS: ReadonlySet<string> = new Set(["|", ">"]);
const BASIC_QUOTES = '"""';
const MULTI_LINE_QUOTES: readonly string[] = [BASIC_QUOTES, "'''"];
/** A line that ends with an odd number of backslashes: a TOML basic string joins it on. */
const JOINING_RE = /(?<!\\)(?:\\\\)*\\[ \t]*$/;
const MANIFEST_NAME_RE = /(?:^|\/)package\.json$/;
const SCRIPTS_KEY = "scripts";

const JSON_FILE_RE = /\.json$/i;
const YAML_FILE_RE = /\.ya?ml$/i;

/**
 * Whether a data file is an API description (an OpenAPI document) or a part one reaches by
 * `$ref`: its values are data the generator reads, never commands, so the YAML command migration
 * leaves it as it is (file-migrations.ts) and an old name in it runs nothing. A CI config is
 * never one.
 */
export function isApiDescriptionFile(file: DataFile, readers: DocumentReaders): boolean {
  if (file.isApiPart) {
    return true;
  }
  const reader = JSON_FILE_RE.test(file.path)
    ? readers.json
    : YAML_FILE_RE.test(file.path)
      ? readers.yaml
      : undefined;
  if (reader === undefined || file.isCiKind || isCiConfigFile(file.path)) {
    return false;
  }
  const read = reader.read(file.text);
  return read.kind === "read" && isApiDescription(read.documents);
}

/** The lines where a data file's lists or decoded strings hold a command of the old generator. */
export function dataCommandLines(
  file: DataFile,
  readers: DocumentReaders,
  lineAt: LineAt,
  isOpen: IsOpenLine,
) {
  const lines = new Set<number>(manifestScriptLines(file, readers, lineAt, isOpen));
  const listed = commandArrayLine(file.path, file.text, readers);
  if (listed !== undefined) {
    lines.add(listed);
  }
  const isPlace = isStructuredFile(file.path) && !file.isRun ? hasCommandShape : hasCommandPlace;
  for (const { value, start } of decodedStrings(file.path, file.text, readers)) {
    const index = value
      .split(NEWLINE)
      .findIndex((line) => namesOldName(line) && isPlace(withoutUrls(line)));
    if (index >= 0) {
      lines.add(valueLine(file, start, lineAt, index));
    }
  }
  return lines;
}

/**
 * The file line of a line of a decoded value: a block scalar (`|`, `>`) starts at its indicator,
 * the line before its text, and keeps its lines; a quoted string is read at its start, as the
 * escapes it decodes (`\n`) are no line breaks of the file.
 */
function valueLine(file: DataFile, start: number, lineAt: LineAt, index: number): number {
  if (BLOCK_INDICATORS.has(file.text[start] ?? "")) {
    return lineAt(start) + 1 + index;
  }
  // A TOML multi-line string drops the line break right after its opening quotes.
  const quotes = MULTI_LINE_QUOTES.find((one) => file.text.startsWith(`${one}${NEWLINE}`, start));
  if (quotes === undefined) {
    return lineAt(start);
  }
  const body = file.text.slice(start + quotes.length + NEWLINE.length);
  return lineAt(start) + 1 + rawLineIndex(body, quotes === BASIC_QUOTES, index);
}

/**
 * The index of the file line where the decoded line `index` of a TOML multi-line string body
 * starts. In a basic string (`"""`) a backslash at the end of a line joins it to the next: the
 * line break and the blank space after it, blank lines too, are no part of the value.
 */
function rawLineIndex(body: string, isBasic: boolean, index: number): number {
  const lines = body.split(NEWLINE);
  let raw = 0;
  for (let decoded = 0; decoded < index && raw < lines.length; decoded++) {
    while (isBasic && raw < lines.length - 1 && JOINING_RE.test(lines[raw] ?? "")) {
      raw++;
      while (raw < lines.length - 1 && (lines[raw] ?? "").trim() === "") {
        raw++;
      }
    }
    raw++;
  }
  return raw;
}

/**
 * Whether a data value names the old generator only where its shell prints text: an argument
 * of a printing command, or a line of a here-document a `cat` only prints (printed-heredocs.ts).
 */
function isPrintedValue(value: string): boolean {
  const printed = new Set(textArgumentSpans(value).map(({ start }) => start));
  let printedBodies: readonly Span[] | undefined;
  const isPrintedBody = (start: number, body: string): boolean => {
    printedBodies ??= printedHeredocSpans(value);
    let at = start;
    for (const line of body.split(NEWLINE)) {
      if (namesOldName(line) && !isInSpans(printedBodies, at)) {
        return false;
      }
      at += line.length + NEWLINE.length;
    }
    return true;
  };
  return lexShell({ text: value }).tokens.every(({ kind, span }) => {
    const word = value.slice(span.start, span.end);
    if (kind === "operator" || !namesOldName(word)) {
      return true;
    }
    return kind === "heredoc-bodies" ? isPrintedBody(span.start, word) : printed.has(span.start);
  });
}

/**
 * The lines of a data file's values that name the old generator only as text their shell
 * prints, or as a here-document a command reads (`echo "… openapi-typescript …" >>
 * "$GITHUB_STEP_SUMMARY"`): such a line in command shape runs no generator. A value is read as
 * a shell text whatever its key, since only its words tell print from run.
 */
export function printedValueLines(
  file: DataFile,
  readers: DocumentReaders,
  lineAt: LineAt,
  isOpen: IsOpenLine,
) {
  const lines = new Set<number>();
  for (const { value, start, path } of dataStrings(file.path, file.text, readers)) {
    if (!namesOldName(value)) {
      continue;
    }
    const valueLines = [...value.split(NEWLINE).keys()].map((index) =>
      valueLine(file, start, lineAt, index),
    );
    // A label that the CI platform reads itself runs nothing (platform-labels.ts).
    const isLabel = path !== undefined && isPlatformLabel(file.path, path);
    if (!valueLines.some(isOpen) || !(isLabel || isPrintedValue(value))) {
      continue;
    }
    for (const line of valueLines) {
      lines.add(line);
    }
  }
  return lines;
}

/**
 * The lines of a package.json whose scripts name the old generator: npm runs each script as a
 * shell command, so a name its reader kept there, in any role but text the shell prints
 * (`echo openapi-typescript`), is a command (`zz-run --cmd=openapi-typescript`) unless a step
 * covers it.
 */
function manifestScriptLines(
  file: DataFile,
  readers: DocumentReaders,
  lineAt: LineAt,
  isOpen: IsOpenLine,
) {
  if (!MANIFEST_NAME_RE.test(file.path)) {
    return [];
  }
  const read = readers.json.read(file.text);
  const [root] = read.kind === "read" ? read.documents : [];
  const scripts =
    root?.kind === "map"
      ? root.entries.find(({ key }) => key.kind === "scalar" && key.value === SCRIPTS_KEY)?.value
      : undefined;
  const entries = scripts?.kind === "map" ? scripts.entries : [];
  return entries.flatMap(({ value }) => {
    const line = lineAt(value.start);
    const isMention = value.kind === "scalar" && namesOldName(value.value) && isOpen(line);
    return isMention && !isPrintedValue(value.value) ? [line] : [];
  });
}
