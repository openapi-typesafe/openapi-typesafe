import type { CommandReader } from "./command-readers.js";
import type { FileVariables, VariableProgramUse } from "./file-variables.js";
import type { Change, ManualStep, UnseenValue } from "./migration-findings.js";
import { FLAG_RENAMES } from "./package-names.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";
import type { TextEdit } from "./text-edits.js";
import {
  placedSpan,
  unquotedRawText,
  type WordSpan,
  wordSpanOf,
  writtenSpanOf,
} from "./word-places.js";

/**
 * The findings of the words that a program gets as arguments: renamed flags of the generator, old
 * flags in a variable they expand, and one step for the flags after a program that may be the
 * generator or another one. Text appended to a variable's value is such words too.
 */

/** Names the place of an offset for the report: a script name, or `file:line`. */
export type Locate = (offset: number) => string;

/** Words of another text of the same file whose old flags are renamed with a generator's name. */
export interface SiteWords {
  /** The path the other text is read at (call-graph/shell-bodies.ts `scriptTextPath`). */
  readonly path: string;
  readonly words: readonly ShellWord[];
}

/** What the migration found at one offset of the text. */
export interface Finding {
  readonly offset: number;
  /**
   * The callers in other scripts of the manifest whose old flags are renamed only with the
   * generator's name here (json-command-migration.ts makes the edits).
   */
  readonly callerSites?: readonly SiteWords[];
  readonly edit?: TextEdit;
  readonly change?: Change;
  readonly manualStep?: ManualStep;
  /**
   * Where the word that the step names is written, from its first character to after its last:
   * the step names it by the text of the file there (shell-policy/step-words.ts).
   */
  readonly wordSpan?: WordSpan;
  /**
   * Where a word is written that blocks the rename of its invocation (proven-rename.ts): a flag
   * that quotes split, or a variable that holds or may hold flags. A kept name's step names it.
   */
  readonly blockerSpan?: WordSpan;
  /** Why the blocking word may hold old flags, when it is a value the tool cannot see. */
  readonly blockerValue?: UnseenValue;
  /** Where the finding is for a variable that holds a command (shell-policy/held-path-uses.ts). */
  readonly held?: HeldProgram;
}

/**
 * A finding's part in a variable that holds a command: in its `value` (a rename of the program,
 * a flag), after a `use` of it as the program (a flag), or a use that runs it after a PATH change
 * (`path-use`), which keeps every rename of the value and its uses.
 */
export type HeldProgram =
  | { readonly role: "value" | "use"; readonly name: string }
  | {
      readonly role: "path-use";
      readonly name: string;
      readonly searchPath: "wrapper" | "open";
      /** The use as the step names it: its word and place (`$GEN` at gen.sh:3). */
      readonly use: string;
      /** Where the file writes the values of the variable, where its reader knows them. */
      readonly valueSpans?: readonly WordSpan[] | undefined;
    };

/**
 * A change without the variable whose value holds its command: two readings of one place, one
 * of which sees that variable, make the same change of the text.
 */
export function withoutValue(change: Change | undefined): Change | undefined {
  if (change?.kind !== "command-renamed" && change?.kind !== "flag-renamed") {
    return change;
  }
  const { inValueOf: _inValueOf, ...rest } = change;
  return rest;
}

/** The flag that a word passes before any `=`, as the program gets it: `"-it"` passes `-it`. */
const passedFlag = (text: string): string => text.split("=", 1)[0] as string;

/**
 * A renamed flag of the generator, alone (`-it`) or with its value (`--redoc=r.yaml`), as the
 * program gets it after quote removal (`"-it"`). A flag whose characters quotes split where the
 * file writes it (`-i't'`, word-places.ts) has no place to edit, so it is a step that names it.
 */
export function flagFindings(word: ShellWord, locate: Locate): Finding[] {
  const passed = unquotedRawText(word, 0);
  const flag = passedFlag(passed.text);
  const to = FLAG_RENAMES.get(flag);
  if (to === undefined) {
    return [];
  }
  const offset = word.start;
  const location = locate(offset);
  if (passed.text !== flag) {
    // `--redoc=r.yaml`, `-it=true`: openapi-typescript 7 acted only on the exact word
    // (package-names.ts), so a rename would turn on what did nothing; the step names it.
    const manualStep: ManualStep = { kind: "old-flag-left", location, flag: passed.text };
    return [{ offset, manualStep, wordSpan: writtenSpanOf(word) }];
  }
  const span = placedSpan(passed, flag.length);
  if (span === undefined) {
    const manualStep: ManualStep = { kind: "split-flag", location, flag };
    return [{ offset, manualStep, blockerSpan: writtenSpanOf(word) }];
  }
  const edit: TextEdit = { ...span, text: to };
  // The report names the line of the edit: the word may start in a value make pastes before it
  // (`\` at the end of the value, `-it` in the recipe), which is not where the flag changes.
  const change: Change = { kind: "flag-renamed", location: locate(span.start), from: flag, to };
  return [{ offset, edit, change }];
}

/** The flags of a variable's value that the generator renamed, each once. */
function renamedFlags(value: string, reader: CommandReader): string[] {
  const flags = reader
    .commands(value)
    .flat()
    .map((word) => passedFlag(word.value));
  return [...new Set(flags.filter((flag) => FLAG_RENAMES.has(flag)))];
}

/** The findings of one argument of the generator: a renamed flag, or a variable that holds one. */
function argumentFindings(word: ShellWord, locate: Locate, variables: FileVariables): Finding[] {
  const reference = variables.referenceAt(word);
  if (reference === undefined) {
    return flagFindings(word, locate);
  }
  const flags = renamedFlags(reference.value, reference.reader);
  if (flags.length === 0) {
    return [];
  }
  const manualStep: ManualStep = {
    kind: "flags-in-variable",
    location: locate(word.start),
    variable: reference.written,
    flags,
  };
  const wordSpan = writtenSpanOf(word);
  return [{ offset: word.start, manualStep, wordSpan, blockerSpan: wordSpan }];
}

/** The old flags that findings rename, or report in a variable's value. */
const oldFlagsOf = (findings: readonly Finding[]): string[] =>
  findings.flatMap(({ change, manualStep }) => {
    if (change?.kind === "flag-renamed") {
      return [change.from];
    }
    return manualStep?.kind === "flags-in-variable" ? [...manualStep.flags] : [];
  });

/** Where the program of some arguments is: the offset its one step names. */
export interface ProgramPlace {
  readonly offset: number;
  readonly use: VariableProgramUse | undefined;
  /** Where the program word is written, so the step names it as the Source writes it. */
  readonly wordSpan?: WordSpan;
}

/** The place of a program word, and what its variable may run. */
export const programPlace = (
  word: ShellWord,
  use: VariableProgramUse | undefined,
): ProgramPlace => ({
  offset: word.start,
  use,
  wordSpan: wordSpanOf(word),
});

/**
 * The findings of the arguments that a program gets. After a program that may be the generator
 * or another one (some definitions of its variable, a default, a value set where the tool does not
 * read) they are one step at the program's place that names the old flags, since the tool cannot
 * tell which program runs there.
 */
export function programArgumentFindings(
  words: ShellCommand,
  { offset, use, wordSpan }: ProgramPlace,
  locate: Locate,
  variables: FileVariables,
): Finding[] {
  const found = words.flatMap((word) => argumentFindings(word, locate, variables));
  if (use?.program !== "generator-or-other") {
    return found;
  }
  const flags = [...new Set(oldFlagsOf(found))];
  if (flags.length === 0) {
    return [];
  }
  const location = locate(offset);
  const manualStep: ManualStep = {
    kind: "variable-not-only-generator",
    location,
    variable: use.written,
    flags,
  };
  return [wordSpan === undefined ? { offset, manualStep } : { offset, manualStep, wordSpan }];
}

/**
 * Text appended to the value of a variable (`GEN += -it`, `G+=" -it"`, `"npx …" + " -it"`): its
 * words are arguments of the program that the value runs before them, so their old flags are
 * renamed where they are written when that program is the generator, and reported when it may be
 * another one.
 */
export interface AppendedValue {
  readonly words: ShellCommand;
  readonly program: VariableProgramUse;
}
