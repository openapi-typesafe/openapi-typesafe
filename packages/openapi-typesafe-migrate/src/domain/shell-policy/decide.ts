import { packageReference } from "../old-package-words.js";
import { GENERATOR_COMMAND } from "../package-names.js";
import { programPath } from "../program-paths.js";
import type { ScriptText } from "../shell-invocations/script-text.js";
import type { LexedWord, WordPart } from "../shell-lexer/word-parts.js";
import type { ShellWord } from "../shell-word-parts.js";
import { sourceSpan } from "../source/source-map.js";
import type { Span } from "../source/span.js";
import {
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
  const start = lexed.span.start + at;
  const span = sourceSpan(script.map, { start, end: start + GENERATOR_COMMAND.length });
  return span === undefined ? undefined : { kind: "rename", span };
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
 * The program word of a command: the generator is renamed, a pinned one or a file of the old
 * package gets its own step. A program made with a glued expansion is never renamed.
 */
function decideProgram(policy: PolicyWord, pieces: readonly WordPiece[]): Decision {
  if (hasExpansion(lastSegment(pieces))) {
    return IGNORE;
  }
  const { path, suffix } = programPath(policy.word);
  if (path.includes(PATH_SEPARATOR)) {
    return decideProgramPath(policy, path, suffix);
  }
  const { name, isPinned } = packageReference(path.slice(0, path.length - suffix.length));
  if (name !== GENERATOR_COMMAND) {
    return IGNORE;
  }
  return isPinned
    ? { kind: "step", step: "versioned-command" }
    : (renameAtEnd(policy, suffix) ?? IGNORE);
}

/**
 * Decides what to do with a word in its role. A word the role rules do not change that names an
 * original package gets a step, never silence: the tool cannot tell what runs it.
 */
export function decide(policy: PolicyWord, role: WordRole): Decision {
  const pieces = wordPieces(policy.script.text, policy.lexed.parts);
  const decided = role === "program" ? decideProgram(policy, pieces) : IGNORE;
  if (decided.kind !== "ignore") {
    return decided;
  }
  return piecesNameOldPackage(pieces) ? OLD_NAME : IGNORE;
}

/** The parts of a word before its first quote or expansion that never closes. */
function partsBeforeUnclosed(parts: readonly WordPart[]): readonly WordPart[] {
  const at = parts.findIndex(
    (part) =>
      part.kind !== "literal" && part.kind !== "escape" && part.kind !== "hole" && !part.isClosed,
  );
  return at === -1 ? parts : parts.slice(0, at);
}

/**
 * Decides on a word in no role, as `decide` does on an argument: never a rename. A quote that
 * never closes (`openapi-typescript' a`) has no end bash agrees on, so the text before it is
 * decided too: a name glued to it gets a step.
 */
export function decideWord(script: ScriptText, lexed: LexedWord): Decision {
  const before = partsBeforeUnclosed(lexed.parts);
  const isOld = [lexed.parts, before].some((parts) =>
    piecesNameOldPackage(wordPieces(script.text, parts)),
  );
  return isOld ? OLD_NAME : IGNORE;
}

/** Decides on the value of a variable passed to a program (`make GEN=openapi-typescript`). */
export function decideValue(policy: PolicyWord, from: number): Decision {
  const pieces = wordPieces(policy.script.text, policy.lexed.parts, from);
  return piecesNameOldPackage(pieces) ? OLD_NAME : IGNORE;
}
