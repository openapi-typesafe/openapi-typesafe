import type { ManualStep } from "../domain/migration-findings.js";
import { GENERATOR_COMMAND } from "../domain/package-names.js";
import { lineLocator } from "../domain/text-lines.js";
import {
  hasCommandPlace,
  hasCommandShape,
  isKeyMention,
  isSelectorMention,
} from "./command-places.js";
import {
  dataCommandLines,
  type IsOpenLine,
  isApiDescriptionFile,
  type LineAt,
  printedValueLines,
} from "./data-value-mentions.js";
import { documentCode, isMarkdownFile, isPackageName } from "./document-code.js";
import type { ShellTextKind } from "./file-migrations.js";
import { longOptionSteps } from "./long-option-accounting.js";
import {
  type LineOutcomes,
  type MentionOutcome,
  putOutcome,
  safe,
  UNACCOUNTED,
} from "./mention-outcomes.js";
import { isNixPackageBinding } from "./nix-bindings.js";
import { isNonRunFile, isStructuredFile, nonCommandLines } from "./non-run-files.js";
import { namesOldName, OLD_NAME_RE, oldNameWord, withoutUrls } from "./old-name-words.js";
import type { DocumentReaders } from "./ports.js";
import {
  nixShellOutcomes,
  SHELL_VIEWS,
  type ShellMentions,
  type ShellView,
  shellOutcomes,
} from "./shell-text-mentions.js";
import type { LeftWord } from "./step-answers.js";
import type { CoversLine } from "./step-coverage.js";

/**
 * The accounting of old generator names at the single exit of the project plan (ADR-048, "Fail
 * closed", stage (b)). The migration removes openapi-typescript, so every mention of it left in
 * a final text gets exactly one outcome (mention-outcomes.ts), whatever reader did or did not
 * read the file:
 * - a step that names it covers it (step-answers.ts; step-coverage.ts: a step at its line, its
 *   word or its item, or a step the file locates by a key, which names a value and not a line);
 * - it is safe, for a reason of the closed `SafeReason`;
 * - otherwise it is unaccounted, and gets an `old-name-left` step at its line.
 * Lines are the unit: a mention is a line that names the old generator as a whole word (or, in a
 * data file, a string that does once its escapes are decoded, or a list of strings that is a
 * command of it). The other half of a mix, an old long option, is long-option-accounting.ts.
 */

/** A mention of the old generator: its 1-based line and its outcome. */
export interface Mention {
  readonly line: number;
  readonly outcome: MentionOutcome;
}

/** A planned file as the accounting sees it: its final text and how it is read. */
export interface AccountedFile {
  readonly path: string;
  readonly text: string;
  /** The kind of shell text the migration read the file as, if any. */
  readonly shellKind: ShellTextKind | undefined;
  /** Whether a shell runs the file or a part of it (shell-run-files.ts). */
  readonly isRun: boolean;
  /** Whether an API description of the project reaches the file by `$ref`. */
  readonly isApiPart: boolean;
  /** Whether the project's CI configs make the file one of theirs (yaml-reach.ts). */
  readonly isCiKind: boolean;
}

const NEWLINE = "\n";
const ESCAPE = "\\";
const MAKE_EVAL_RE = /\$[({]eval\b/;
/** A text file is read for command shape only, except these, which run their lines. */
const TEXT_FILE_RE = /\.txt$/i;
const COMMAND_TEXT_FILE_RE = /(?:^|\/)CMakeLists\.txt$/;

/**
 * The outcome of a line outside any shell text: in a command-like place it is unaccounted
 * (command-places.ts; in a structured data file only in command shape), and so is a part of a
 * dependency selector key, which matches the removed package; as a key it names a dependency;
 * any other is data in a data file and prose elsewhere.
 */
function lineOutcome(line: string, isStructured: boolean): MentionOutcome {
  const read = withoutUrls(line);
  if (!OLD_NAME_RE.test(read)) {
    return safe("url");
  }
  if ((isStructured ? hasCommandShape : hasCommandPlace)(read) || isSelectorMention(read)) {
    return UNACCOUNTED;
  }
  if (isKeyMention(read)) {
    return safe("dependency-key");
  }
  return safe(isStructured ? "data-value" : "prose");
}

/**
 * The outcome of a line outside a file's shell texts. In a shell kind's file such a line is a
 * value its reader reads where it is expanded (a Makefile's assignment, a Dockerfile's `ENV` or
 * `LABEL`), and the value readers give its steps; stage (e) of "Fail closed" makes those readers
 * Closed or Open. A value left with the old name in command shape and no step of a reader
 * is unaccounted (round 28, s-open-quote-end: a quote that closes in the recipe made the value
 * text there, which rc.16 renamed). Elsewhere the line rules of `lineOutcome` decide.
 */
function outsideOutcome(line: string, view: ShellView | undefined, isStructured: boolean) {
  if (view === undefined) {
    return lineOutcome(line, isStructured);
  }
  // make runs what an `eval` writes, in quotes and dollars that these line rules do not undo.
  const isRun = MAKE_EVAL_RE.test(line) || hasCommandShape(withoutUrls(line));
  return isRun ? UNACCOUNTED : safe("data-value");
}

/** Whether a text file's lines are read for command shape only (not a CMake list, not run). */
const isPlainTextFile = (file: AccountedFile): boolean =>
  TEXT_FILE_RE.test(file.path) && !COMMAND_TEXT_FILE_RE.test(file.path) && !file.isRun;

/**
 * The outcomes of the lines outside a file's shell texts: by the line rules above, a comment
 * line, or text a shell prints (blanked in the view, or a printed data value).
 */
function addLineOutcomes(
  file: AccountedFile,
  view: ShellView | undefined,
  printed: ReadonlySet<number>,
  outcomes: LineOutcomes,
): void {
  const lines = (view?.text ?? file.text).split(NEWLINE);
  const comments = nonCommandLines(file.path, lines);
  const isStructured = (isStructuredFile(file.path) && !file.isRun) || isPlainTextFile(file);
  const original = file.text.split(NEWLINE);
  for (const [index, line] of lines.entries()) {
    const at = index + 1;
    if (outcomes.has(at) || !namesOldName(original[index] ?? "")) {
      continue;
    }
    const isPrinted = !namesOldName(line) || printed.has(at);
    const outcome = comments.has(index)
      ? safe("comment")
      : isNixPackageBinding(file.path, line)
        ? safe("package-definition")
        : outsideOutcome(line, view, isStructured);
    outcomes.set(at, isPrinted ? safe("printed-text") : outcome);
  }
}

const nonRunOutcome = (): MentionOutcome => safe("non-run-file");

/**
 * The outcome of a line of a Markdown document: unaccounted where its code (a fenced block, a
 * code span, a shell prompt; document-code.ts) runs the old name in command shape (after a
 * launcher, or with an argument), prose otherwise: a code span of the name alone names the
 * package. A document is read, not run, but its code is what a reader types.
 */
function documentOutcome(text: string): (line: number) => MentionOutcome {
  const code = documentCode(text.split(NEWLINE));
  return (line) => {
    const pieces = code[line - 1] ?? [];
    const isCommand = pieces.some((piece) => {
      const read = withoutUrls(piece);
      return OLD_NAME_RE.test(read) && hasCommandShape(read) && !isPackageName(read);
    });
    return isCommand ? UNACCOUNTED : safe("prose");
  };
}

/** The outcome of each line that names the old generator, before the steps are counted. */
function mentionOutcomes(
  file: AccountedFile,
  readers: DocumentReaders,
  lineAt: LineAt,
  isOpen: IsOpenLine,
): ShellMentions {
  const isNonRun =
    !file.isRun && (isNonRunFile(file.path, file.text) || isApiDescriptionFile(file, readers));
  const view = file.shellKind === undefined ? undefined : SHELL_VIEWS[file.shellKind](file.text);
  const found =
    view === undefined
      ? nixShellOutcomes(file.path, file.text, lineAt)
      : shellOutcomes(view, lineAt);
  const { outcomes } = found;
  const isData = isStructuredFile(file.path) && !file.isRun && view === undefined;
  const printed = isData ? printedValueLines(file, readers, lineAt, isOpen) : new Set<number>();
  addLineOutcomes(file, view, printed, outcomes);
  if (isNonRun) {
    const outcome = isMarkdownFile(file.path) ? documentOutcome(file.text) : nonRunOutcome;
    const safeLines = [...outcomes.keys()].map((at): [number, MentionOutcome] => [at, outcome(at)]);
    return { outcomes: new Map(safeLines), wordLines: found.wordLines };
  }
  for (const line of dataCommandLines(file, readers, lineAt, isOpen)) {
    putOutcome(outcomes, line, UNACCOUNTED);
  }
  return found;
}

/** What this accounting looks for: the name of the old generator. */
const OLD_GENERATOR: LeftWord = { kind: "name", word: GENERATOR_COMMAND };

/** Whether a step covers a mention: at its line, or at another line of its word. */
function isCovered(path: string, line: number, found: ShellMentions, covers: CoversLine) {
  const [first, last] = found.wordLines.get(line) ?? [line, line];
  for (let at = first; at <= last; at += 1) {
    if (covers(path, at, OLD_GENERATOR)) {
      return true;
    }
  }
  return false;
}

/**
 * The mentions of the old generator in a planned file, each with its one outcome (above). A
 * file of a kind that never runs its text (non-run-files.ts) is safe as a whole, unless a shell
 * runs it.
 */
export function fileMentions(
  file: AccountedFile,
  readers: DocumentReaders,
  covers: CoversLine,
): Mention[] {
  if (!file.text.includes(GENERATOR_COMMAND) && !file.text.includes(ESCAPE)) {
    return [];
  }
  const lineAt = lineLocator(file.text);
  const isOpen = (line: number): boolean => !covers(file.path, line, OLD_GENERATOR);
  const found = mentionOutcomes(file, readers, lineAt, isOpen);
  return [...found.outcomes].map(([line, outcome]) => ({
    line,
    outcome: isCovered(file.path, line, found, covers) ? { kind: "step" } : outcome,
  }));
}

/**
 * The accounting steps of a planned file: an `old-name-left` step at each line whose mention is
 * unaccounted (above), in the order of the text, then its `old-flag-left` steps.
 */
export function accountingSteps(
  file: AccountedFile,
  readers: DocumentReaders,
  covers: CoversLine,
): ManualStep[] {
  const lines = fileMentions(file, readers, covers)
    .filter(({ outcome }) => outcome.kind === "unaccounted")
    .map(({ line }) => line)
    .sort((one, other) => one - other);
  const texts = lines.length === 0 ? [] : file.text.split(NEWLINE);
  const step = (line: number, alsoLines?: readonly number[]): ManualStep => ({
    kind: "old-name-left",
    location: `${file.path}:${line}`,
    word: oldNameWord(texts[line - 1] ?? "") ?? GENERATOR_COMMAND,
    ...(alsoLines === undefined || alsoLines.length === 0 ? {} : { alsoLines }),
  });
  // A document gets one step, at its first line of code that runs the old name.
  const [first, ...more] = lines;
  const isDocument = isMarkdownFile(file.path) && !file.isRun;
  const documentSteps = first === undefined ? [] : [step(first, more)];
  const names = isDocument ? documentSteps : lines.map((at) => step(at));
  return [...names, ...longOptionSteps(file, covers)];
}
