import type { Finding } from "./argument-findings.js";
import type { IgnoredSource } from "./ignored-sources.js";
import { NO_CALLED_MAKEFILES } from "./make-calls.js";
import { withIncludedFiles } from "./make-includes.js";
import { joinedMakefile, placeFindings } from "./makefile-reading.js";
import type { Change, ManualStep, WordRename } from "./migration-findings.js";
import { PACKAGE_RENAMES } from "./package-names.js";
import { lineAt, lineLocator } from "./text-lines.js";
import type { WordSpan } from "./word-places.js";

/**
 * The reader of an ignored file that a Makefile includes (ADR-015, amended by ADR-048 step 5).
 * Make reads such a file as Makefile lines, so the tool reads it as it reads a listed Makefile:
 * the make front-end gives its recipes, values and function texts as embedded scripts, and the
 * shared lexer, InvocationFinder, policy and data-safety rule decide every word. The file is
 * read alone: what it includes is another file the tool does not know. The tool may not change
 * an ignored file, so any finding of that read (a rename or a step) means the file names an old
 * package, and the first one by its place is the word the step shows. One rule decides for a
 * listed and an ignored file: text that a listed Makefile would leave alone (a condition, a
 * prerequisite, a comment of the shell) names nothing in an ignored one either.
 */

/** The renames that change an old name (not a flag): the generator's or a package's. */
const NAME_CHANGES: ReadonlySet<string> = new Set<Change["kind"]>([
  "command-renamed",
  "package-name-renamed",
]);
/** The steps that name an old package: its name, a pinned name, a file of it. */
const NAME_STEPS: ReadonlySet<string> = new Set<ManualStep["kind"]>([
  "versioned-command",
  "pinned-package",
  "old-package-file",
  "old-name-in-command",
  "script-not-shell",
]);
const NEW_NAMES: ReadonlySet<string> = new Set(PACKAGE_RENAMES.values());

/**
 * Whether a finding is about an old name. The flags of the generator and the variables around
 * it (`$(DC) exec -it`, whose program the file alone does not know) are about a command, not a
 * name: they say nothing of the old packages by themselves.
 */
function namesOldPackage({ change, manualStep }: Finding): boolean {
  if (manualStep?.kind === "uncertain-make-text") {
    return nameRename(manualStep.renames) !== undefined;
  }
  return NAME_CHANGES.has(change?.kind ?? "") || NAME_STEPS.has(manualStep?.kind ?? "");
}

/** The rename of an old name among the renames a step names, or undefined. */
const nameRename = (renames: readonly WordRename[]): WordRename | undefined =>
  renames.find((rename) => NEW_NAMES.has(rename.to));

/**
 * The word a step names in a field of its own, or undefined: its word, its package file, or
 * the package it pins (`npm i openapi-typescript@6` names `openapi-typescript`).
 */
function stepWord(step: ManualStep | undefined): string | undefined {
  if (step === undefined) {
    return undefined;
  }
  if (step.kind === "uncertain-make-text") {
    return nameRename(step.renames)?.from;
  }
  if (step.kind === "pinned-package") {
    return step.name;
  }
  return "word" in step ? step.word : "path" in step ? step.path : undefined;
}

/** The text of a word span: one stretch, its pieces, or the characters it is written in. */
const spanText = (text: string, { start, end, written, pieces }: WordSpan): string =>
  pieces?.map((piece) => text.slice(piece.start, piece.end)).join("") ??
  written?.map((at) => text[at]).join("") ??
  text.slice(start, end);

/**
 * The word a finding is about, as the file writes it: the step's word, or the edited text. Code
 * of another program (`script-not-shell`) has no word of its own: the old package its line
 * names stands for it.
 */
function foundWord(text: string, finding: Finding): string {
  const { manualStep, edit, wordSpan } = finding;
  const span = edit ?? wordSpan;
  const word = stepWord(manualStep) ?? (span === undefined ? undefined : spanText(text, span));
  return word ?? namedPackage(lineText(text, finding.offset)) ?? "";
}

/** The first old package that a text names, or undefined. */
const namedPackage = (text: string): string | undefined =>
  [...PACKAGE_RENAMES.keys()].find((name) => text.includes(name));

/** The text of the line that holds `offset`. */
function lineText(text: string, offset: number): string {
  const start = text.lastIndexOf("\n", offset - 1) + 1;
  const end = text.indexOf("\n", offset);
  return text.slice(start, end === -1 ? text.length : end);
}

/** The findings of an ignored file read alone as a listed Makefile, in the order of their place. */
function ignoredFindings(path: string, text: string): Finding[] {
  const source = withIncludedFiles(text, path, NO_CALLED_MAKEFILES);
  const joined = joinedMakefile(source, path, NO_CALLED_MAKEFILES);
  const lineOf = lineLocator(text);
  const { findings } = placeFindings(joined, { read: joined.source.own, file: path, lineOf });
  return findings.filter(namesOldPackage).sort((left, right) => left.offset - right.offset);
}

/** The first word in the text of an ignored file that names an old package, or undefined. */
export function oldPackageMention(path: string, text: string): IgnoredSource | undefined {
  const [first] = ignoredFindings(path, text);
  return first === undefined
    ? undefined
    : { path, line: lineAt(text, first.offset), word: foundWord(text, first) };
}
