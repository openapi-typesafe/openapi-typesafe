import { packageReference } from "../old-package-words.js";
import { GENERATOR_COMMAND, namesGeneratorPart } from "../package-names.js";
import { isWindowsPathWord, programPath } from "../program-paths.js";
import type { ScriptText } from "../shell-invocations/script-text.js";
import type { LexedWord } from "../shell-lexer/word-parts.js";
import type { ShellWord } from "../shell-word-parts.js";
import { type SourceMap, sourceEnd, sourceOffset, sourceSpan } from "../source/source-map.js";
import { type Span, spanLength } from "../source/span.js";
import {
  blankSeparated,
  braceAlternatives,
  hasBlank,
  hasExpansion,
  lastSegment,
  piecesNameOldPackage,
  type WordPiece,
  wordPieces,
} from "./word-pieces.js";

/**
 * The policy of ADR-048: one pure function that decides what to do with a word in its role. It
 * renames the generator where the word runs it and the name has one place in the Source, gives a
 * step where the word names an original package that the tool may not change, and ignores the
 * rest. Glue is read on the word's pieces, never on its text.
 */

/** A word of a script: its lexed parts, the same word for the role tables, and its script. */
export interface PolicyWord {
  readonly script: ScriptText;
  readonly lexed: LexedWord;
  readonly word: ShellWord;
}

/** The role of a word in its command. */
export type WordRole = "program" | "argument";

/** Why a word gets a step. */
export type StepKind = "versioned-command" | "old-package-file" | "old-name-in-command";

export type Decision =
  | { readonly kind: "rename"; readonly span: Span }
  | { readonly kind: "step"; readonly step: StepKind }
  | { readonly kind: "ignore" };

const IGNORE: Decision = { kind: "ignore" };
const VERSIONED: Decision = { kind: "step", step: "versioned-command" };
const PINNED_GENERATOR = `${GENERATOR_COMMAND}@`;
const OLD_NAME: Decision = { kind: "step", step: "old-name-in-command" };
const PATH_SEPARATOR = "/";
const BIN_FOLDER = "/.bin/";
const OLD_PACKAGE_FOLDER = `node_modules/${GENERATOR_COMMAND}/`;
const QUOTES: ReadonlySet<string> = new Set(["'", '"']);

/**
 * The rename of the generator's name at the end of a program word, or undefined when quotes or
 * escapes split it: it has no one place to edit. Only quotes and the Windows suffix may follow
 * the name where it is written in one piece; else that piece is another part of a path
 * (`a/openapi-typescript/node_modules/.bin/openapi-typescrip\t`).
 */
function renameAtEnd(policy: PolicyWord, suffix: string): Decision | undefined {
  const { script, lexed } = policy;
  const raw = script.text.slice(lexed.span.start, lexed.span.end);
  const at = raw.lastIndexOf(GENERATOR_COMMAND);
  const tail = [...raw.slice(at + GENERATOR_COMMAND.length)].filter((char) => !QUOTES.has(char));
  if (at === -1 || tail.join("") !== suffix) {
    return undefined;
  }
  // A first character written with a `\` (`\openapi-typescript`) keeps it: bash reads it as
  // the character, cmd.exe as a folder separator (windows-program-suffix.test.ts).
  const start = lexed.span.start + at;
  const span = sourceSpan(script.map, { start, end: start + GENERATOR_COMMAND.length });
  // A name with a decoded character (`openapi-\x74ypescript` in `$'…'`) is not written there.
  const isAsWritten = span !== undefined && spanLength(span) === GENERATOR_COMMAND.length;
  return isAsWritten ? { kind: "rename", span } : undefined;
}

/** A program given by a path without expansions in its name (`node_modules/.bin/…`). */
function decideProgramPath(policy: PolicyWord, path: string, suffix: string): Decision {
  if (path.includes(OLD_PACKAGE_FOLDER)) {
    return { kind: "step", step: "old-package-file" };
  }
  if (path.endsWith(`${BIN_FOLDER}${GENERATOR_COMMAND}${suffix}`)) {
    return renameAtEnd(policy, suffix) ?? OLD_NAME;
  }
  // A generator installed elsewhere (`/usr/local/bin/…`, `C:\tools\….cmd`): the new one may
  // not be there. A Windows path is read as written, so its pieces name no folder.
  return path.endsWith(`${PATH_SEPARATOR}${GENERATOR_COMMAND}${suffix}`) ? OLD_NAME : IGNORE;
}

/**
 * Whether a program's last segment pins the generator with a version that an expansion or a
 * hole gives (`openapi-typescript@$V`, `openapi-typescript@${{ inputs.v }}`): whatever the
 * value, the word runs a pinned generator, which gets its own step, as a literal version does.
 */
function isPinnedByExpansion(segment: readonly WordPiece[]): boolean {
  const [first] = segment;
  return first?.kind === "text" && first.text.startsWith(PINNED_GENERATOR);
}

/** The texts between the expansions of pieces, each joined across its quotes. */
function textRuns(pieces: readonly WordPiece[]): string[] {
  const runs = [""];
  for (const piece of pieces) {
    if (piece.kind === "expansion") {
      runs.push("");
    } else {
      runs[runs.length - 1] += piece.text;
    }
  }
  return runs;
}

/** Where a program's suffix starts: a version or a Windows extension (`@1`, `.cmd`). */
const SUFFIX_START = /[@.]/;

/**
 * Whether texts with an expansion between each two can spell the generator's name, each
 * expansion filled with any text: a glob match, linear in the length of the texts. The last text
 * may end in a suffix (`openapi-$K@1`, `${A}typescript.cmd`).
 */
function maySpellGenerator(runs: readonly string[]): boolean {
  const first = runs[0] ?? "";
  const lastRun = runs[runs.length - 1] ?? "";
  const suffixAt = lastRun.search(SUFFIX_START);
  const last = suffixAt === -1 ? lastRun : lastRun.slice(0, suffixAt);
  if (!GENERATOR_COMMAND.startsWith(first)) {
    return false;
  }
  let at = first.length;
  for (const middle of runs.slice(1, -1)) {
    const found = GENERATOR_COMMAND.indexOf(middle, at);
    if (found === -1) {
      return false;
    }
    at = found + middle.length;
  }
  return GENERATOR_COMMAND.length - last.length >= at && GENERATOR_COMMAND.endsWith(last);
}

/**
 * Whether a program with expansions may be the generator once they are filled: its texts hold
 * a half of the name (`openapi-$KIND`, `${A}typescript`) and can still spell it.
 */
const mayCompleteGenerator = (segment: readonly WordPiece[]): boolean => {
  const runs = textRuns(segment);
  return runs.some(namesGeneratorPart) && maySpellGenerator(runs);
};

/**
 * The program word of a command: the generator is renamed, a pinned one or a file of the old
 * package gets its own step. A program made with a glued expansion is never renamed; one whose
 * text holds a half of the generator's name (`openapi-$KIND`, `${A}typescript`) may be the
 * generator once the expansion is filled, so it gets a step: the tool cannot tell.
 */
function decideProgram(policy: PolicyWord, pieces: readonly WordPiece[]): Decision {
  const segment = lastSegment(pieces);
  if (hasExpansion(segment)) {
    if (isPinnedByExpansion(segment)) {
      return VERSIONED;
    }
    return mayCompleteGenerator(segment) ? OLD_NAME : IGNORE;
  }
  const { path, suffix } = programPath(policy.word, policy.script.isWindowsShell === true);
  if (path.includes(PATH_SEPARATOR)) {
    return decideProgramPath(policy, path, suffix);
  }
  const { name, isPinned } = packageReference(path.slice(0, path.length - suffix.length));
  if (name !== GENERATOR_COMMAND) {
    return IGNORE;
  }
  return isPinned ? VERSIONED : (renameAtEnd(policy, suffix) ?? IGNORE);
}

/** The known value of an expansion piece of a word, by its span, or undefined for any text. */
export type ExpansionValue = (span: Span) => string | undefined;

/** The pieces with each expansion whose value is known written as that text. */
const filledPieces = (pieces: readonly WordPiece[], expansionValue: ExpansionValue): WordPiece[] =>
  pieces.map((piece) => {
    const value =
      piece.kind === "expansion" && piece.span !== undefined
        ? expansionValue(piece.span)
        : undefined;
    return value === undefined ? piece : { kind: "text", text: value };
  });

/**
 * Whether a program word with expansions may run the generator once the expansions that the
 * script sets to one plain value are filled with it (`A=openapi-; B=typescript; "$A$B"`), and
 * the others with any text. Such a word gets a step, never a rename: its name is in no one place.
 */
export function mayBeGeneratorWithValues(
  policy: PolicyWord,
  expansionValue: ExpansionValue,
): boolean {
  const pieces = wordPieces(policy.script.text, policy.lexed.parts);
  if (!hasExpansion(lastSegment(pieces))) {
    return false;
  }
  const segment = lastSegment(filledPieces(pieces, expansionValue));
  if (hasExpansion(segment)) {
    return mayCompleteGenerator(segment);
  }
  const name = textRuns(segment).join("");
  const suffixAt = name.search(SUFFIX_START);
  return (suffixAt === -1 ? name : name.slice(0, suffixAt)) === GENERATOR_COMMAND;
}

const BACKSLASH = "\\";

/**
 * Whether a layer outside took Source characters off right before the derived character at
 * `offset`: the `\` of an escape (`\$` in a here-document body), which that layer removes.
 */
const isWrittenEscaped = (map: SourceMap, offset: number): boolean =>
  offset > 0 && sourceOffset(map, offset) > sourceEnd(map, offset);

/**
 * The pieces of a Windows path as cmd.exe reads it: an escape keeps its `\`, and so does an
 * expansion whose `$` a layer outside wrote escaped (`C:\tools\$(npm bin)…` in a here-document
 * that `sh` reads): the `\` that layer took off separates folders where cmd.exe runs the text.
 */
function windowsPieces({ script, lexed }: PolicyWord): WordPiece[] {
  return wordPieces(script.text, lexed.parts, 0, true).flatMap((piece): WordPiece[] =>
    piece.kind === "expansion" &&
    piece.span !== undefined &&
    isWrittenEscaped(script.map, piece.span.start)
      ? [{ kind: "text", text: BACKSLASH }, piece]
      : [piece],
  );
}

/**
 * Decides what to do with a word in its role. A word the role rules do not change that names an
 * original package gets a step, never silence: the tool cannot tell what runs it.
 */
export function decide(policy: PolicyWord, role: WordRole): Decision {
  const { text } = policy.script;
  const pieces = wordPieces(text, policy.lexed.parts);
  const decided = role === "program" ? decideProgram(policy, pieces) : IGNORE;
  if (decided.kind !== "ignore") {
    return decided;
  }
  // A program word with blanks in it is a command line that some layer reads again (a value
  // that `eval` runs), not a program: its pieces are decided as the words it holds.
  const words = role === "program" && hasBlank(pieces) ? blankSeparated(pieces) : [];
  // A Windows path is read both ways: bash reads each `\` as an escape, cmd.exe as a separator
  // (`node_modules\.bin\openapi-typescript.cmd`). Either reading may name the generator.
  const windows = isWindowsPathWord(policy.word.raw) ? [windowsPieces(policy)] : [];
  // A brace list makes a word of each alternative (`{openapi-typescript,x}`): the name is in no
  // one word of the Source, so an alternative that names an old package gives a step.
  const braces = braceAlternatives(text, policy.lexed.parts);
  const all = [pieces, ...words, ...windows, ...braces.words];
  return braces.isUncertain || all.some(piecesNameOldPackage) ? OLD_NAME : IGNORE;
}

/**
 * Decides on a word of text that bash does not run, in no role: never a rename. Such text is
 * never silent, so every blank-separated piece of the word and every segment of a path in one
 * is read: a quote that never closes (`openapi-typescript' a`) holds the rest of the line.
 */
/**
 * Decides a word of text that bash does not run, in its role: as `decide`, but a word that the
 * policy would rename gets a step, since nothing of that text is changed.
 */
export function decideUnread(policy: PolicyWord, role: WordRole): Decision {
  const decided = decide(policy, role);
  return decided.kind === "rename" ? OLD_NAME : decided;
}

/** Decides on the value of a variable passed to a program (`make GEN=openapi-typescript`). */
export function decideValue(policy: PolicyWord, from: number): Decision {
  const pieces = wordPieces(policy.script.text, policy.lexed.parts, from);
  return piecesNameOldPackage(pieces) ? OLD_NAME : IGNORE;
}
