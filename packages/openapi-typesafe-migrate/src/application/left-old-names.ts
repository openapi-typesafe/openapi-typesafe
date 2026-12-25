import {
  type CommandText,
  dockerfileCommandTexts,
  justfileRecipeTexts,
  makefileRecipeTexts,
  makefileShellTexts,
} from "../domain/file-command-texts.js";
import { withoutPrintedText } from "../domain/make-unread-calls.js";
import type { FileMigration, ManualStep } from "../domain/migration-findings.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";
import { textArgumentSpans } from "../domain/shell-invocations/text-arguments.js";
import { lexShell } from "../domain/shell-lexer/shell-lexer.js";
import { commandArrayLine } from "./command-arrays.js";
import { hasCommandPlace, hasCommandShape } from "./command-places.js";
import { decodedStrings } from "./decoded-strings.js";
import type { ShellTextKind } from "./file-migrations.js";
import { isNonRunFile, isStructuredFile, nonCommandLines } from "./non-run-files.js";
import type { DocumentReaders } from "./ports.js";

/**
 * The class guard for an old generator name left without a word (ADR-048, twenty-first review,
 * narrowed in round 20). The migration removes openapi-typescript, so a command that still names
 * it after the run may run a program that is no longer installed. Only a name in a command
 * position counts, never prose, a comment, a URL or a data key:
 * - a file the tool reads as shell text (a script, a Makefile's or a justfile's recipes, a
 *   Dockerfile's instructions): a word of that text, as the shared lexer reads it (the readers
 *   of config files give a step for every command string they read that names it);
 * - a file the tool does not read: any but a kind that never runs its text (non-run-files.ts,
 *   round 21: a deny-list, where it was an allow-list of run configs), at a command-like place,
 *   outside its comment lines, spelling word lists and URLs; in a structured data file only in
 *   command shape (twenty-fourth review), and in a file a shell runs a part of at any such place.
 * Each such file whose migration gives no step of its own gets one step at the first such line.
 */

/**
 * The old generator's name as a whole word: at the start of a line or after a blank, a quote, a
 * path, list or brace separator, an expansion's closing brace (`npx${SEP}openapi-typescript`) or
 * an operator, and not part of another name (`openapi-typescript-x`). An escape before it
 * (`"npx\topenapi-typescript"` in a JSON string, `$'…\t…'`) may be a blank where the text is
 * read, so it starts a word too.
 */
const OLD_NAME_RE = /(?:^|(?<=[\s"'`=,;:|&({}/@])|(?<=\\[tnrv]))openapi-typescript(?![\w-])/m;
const NEWLINE = "\n";
/** A URL's mark: a blank-separated piece with it is a link to the package's page, no command. */
const URL_MARK = "://";
/** Runs of blanks, kept as pieces of their own when a text is split at them. */
const BLANKS_RE = /(\s+)/;

/** A text without its URLs: each blank-separated piece with a URL mark is dropped. */
const withoutUrls = (text: string): string =>
  text
    .split(BLANKS_RE)
    .map((piece) => (piece.includes(URL_MARK) ? "" : piece))
    .join("");

/** Whether a piece of text names the old generator outside its URLs. */
const namesOldName = (text: string): boolean => OLD_NAME_RE.test(withoutUrls(text));

/** The 1-based line of an offset. */
const lineOf = (text: string, offset: number): number =>
  text.slice(0, offset).split(NEWLINE).length;

/** Whether a piece of text has a line with the old name in a command-like place. */
const hasCommandPlaceLine = (text: string): boolean =>
  text.split(NEWLINE).some((line) => hasCommandPlace(withoutUrls(line)));

/**
 * The first line of a shell text with a word that names the old generator, as the shared lexer
 * reads its words: those of its commands and of their redirections, and its here-documents,
 * which a command may read and run (`read -a A <<< "npx,openapi-typescript"; "${A[@]}"`).
 * Comments are no tokens. Text that a command only prints or searches (`echo "…"`, `grep -r …`)
 * is no command place, and a here-document counts only at a command-like place of one of its
 * lines, never in its prose (round 21).
 */
function shellWordOffset({ offset, text }: CommandText): number | undefined {
  const textArguments = new Set(textArgumentSpans(text).map(({ start }) => start));
  const named = lexShell({ text }).tokens.find(({ kind, span }) => {
    const word = text.slice(span.start, span.end);
    if (kind === "operator" || textArguments.has(span.start) || !namesOldName(word)) {
      return false;
    }
    return kind !== "heredoc-bodies" || hasCommandPlaceLine(word);
  });
  return named === undefined ? undefined : offset + named.span.start;
}

/** The shell texts of a file of a kind: a script whole, the recipes and instructions of others. */
const SHELL_TEXTS: Readonly<Record<ShellTextKind, (text: string) => CommandText[]>> = {
  script: (text) => [{ offset: 0, text }],
  makefile: (text) => {
    const read = withoutPrintedText(text);
    return [...makefileRecipeTexts(read), ...makefileShellTexts(read)];
  },
  justfile: justfileRecipeTexts,
  dockerfile: dockerfileCommandTexts,
};

/** The first line of a file's shell texts with a word that names the old generator (above). */
function shellWordLine(text: string, kind: ShellTextKind): number | undefined {
  const offsets = SHELL_TEXTS[kind](text).map(shellWordOffset);
  const first = offsets.find((offset) => offset !== undefined);
  return first === undefined ? undefined : lineOf(text, first);
}

/**
 * The first line of an unread file with the old name in a command-like place (round 21): at the
 * start of a line, a list item or a value (after a quote, `=`, `:`, `,` or a bracket), after a
 * shell operator, after a program that runs or installs it (`npx`, `exec`, `pnpm`), or as a
 * path into `node_modules`, and never as a key (`"openapi-typescript": "^7"`). Prose
 * (`generated by openapi-typescript`), comment lines, spelling word lists and URLs are none.
 */
function commandPlaceLine(text: string, isPlace = hasCommandPlace): number | undefined {
  const lines = text.split(NEWLINE);
  const skipped = nonCommandLines(lines);
  const index = lines.findIndex(
    (line, at) => !skipped.has(at) && namesOldName(line) && isPlace(withoutUrls(line)),
  );
  return index === -1 ? undefined : index + 1;
}

/** The check of a line of an unread file: in a structured data file, command shape only. */
const placeCheck = (path: string) => (isStructuredFile(path) ? hasCommandShape : hasCommandPlace);

/** The step at a line of a file that still names the old generator, or none. */
function leftNameSteps(path: string, line: number | undefined): ManualStep[] {
  const location = `${path}:${line}`;
  return line === undefined ? [] : [{ kind: "old-name-left", location, word: GENERATOR_COMMAND }];
}

/**
 * A file's migration with the step for an old name it leaves without a step of its own: only
 * the words of the shell texts of a file of `kind` are read here (above).
 */
export function withLeftNameStep(
  path: string,
  migration: FileMigration,
  kind: ShellTextKind | undefined,
  readers: DocumentReaders,
): FileMigration {
  if (migration.manualSteps.length > 0) {
    return migration;
  }
  if (kind !== undefined) {
    return { ...migration, manualSteps: leftNameSteps(path, shellWordLine(migration.text, kind)) };
  }
  // The YAML reader reads each string as its own value, so a command whose words are the
  // items of a list (`cmd: [npx, openapi-typescript, a.yaml]`) is read across them (round 23).
  const line = YAML_FILE_RE.test(path)
    ? commandArrayLine(path, migration.text, readers)
    : undefined;
  return line === undefined ? migration : { ...migration, manualSteps: leftNameSteps(path, line) };
}

const YAML_FILE_RE = /\.ya?ml$/i;

/**
 * The steps for a file the migration does not read: any but a kind that never runs its text
 * (non-run-files.ts) gets one where it names the old generator in a command-like place. A file
 * a shell runs a part of (`isRun`, shell-run-files.ts) gets one whatever its kind.
 */
export function unreadFileSteps(
  path: string,
  text: string,
  readers: DocumentReaders,
  isRun = false,
): ManualStep[] {
  if (!isRun && isNonRunFile(path, text)) {
    return [];
  }
  const isPlace = isRun ? hasCommandPlace : placeCheck(path);
  const line = commandPlaceLine(text, isPlace);
  // A command written as a list of strings (`["npx", "openapi-typescript", …]`) may span
  // lines, so it is read across them (command-arrays.ts, round 23).
  const listed = line === undefined ? commandArrayLine(path, text, readers) : undefined;
  const decoded =
    (line ?? listed) === undefined ? decodedLine(path, text, readers, isPlace) : undefined;
  return leftNameSteps(path, line ?? listed ?? decoded);
}

/**
 * The first line of a string of a data file that names the old generator in a command-like
 * place once its escapes are decoded (decoded-strings.ts, round 25).
 */
function decodedLine(
  path: string,
  text: string,
  readers: DocumentReaders,
  isPlace: (line: string) => boolean,
): number | undefined {
  const starts = decodedStrings(path, text, readers)
    .filter(({ value }) => commandPlaceLine(value, isPlace) !== undefined)
    .map(({ start }) => start);
  return starts.length === 0 ? undefined : lineOf(text, Math.min(...starts));
}
