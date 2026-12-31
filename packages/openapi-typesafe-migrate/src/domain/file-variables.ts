import type { CommandReader } from "./command-readers.js";
import { commandRoles } from "./command-roles.js";
import { packageReference } from "./old-package-words.js";
import type { OpenReason } from "./open-reasons.js";
import { GENERATOR_COMMAND } from "./package-names.js";
import { programPath } from "./program-paths.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";
import type { Span } from "./source/span.js";
import type { VariableProgram } from "./variable-programs.js";

/**
 * What the commands of a file know about its variables, and which commands run the generator.
 * The command migration reads them; each file kind (a Makefile, a Dockerfile, a YAML `env`, the
 * assignments of a shell text) answers them from its own definitions (shell-variables.ts).
 */

const RECIPE_PREFIX_RE = /^[@+-]+(?=.)/;

/**
 * The command with the recipe prefix taken off its first word, so `@npx …` runs `npx`, and the
 * word as written starts after it. A shell command never starts with an option, so this changes
 * nothing else.
 */
export function withoutRecipePrefix(words: ShellCommand): ShellCommand {
  const [first, ...rest] = words;
  const prefix = first === undefined ? undefined : RECIPE_PREFIX_RE.exec(first.raw)?.[0];
  if (first === undefined || prefix === undefined) {
    return words;
  }
  const { length } = prefix;
  const written = first.written?.slice(length);
  const writtenEnds = first.writtenEnds?.slice(length);
  const word = {
    start: first.written?.[length] ?? first.start + length,
    end: first.end,
    value: first.value.slice(length),
    raw: first.raw.slice(length),
  };
  const placed = writtenEnds === undefined ? { written } : { written, writtenEnds };
  return [written === undefined ? word : { ...word, ...placed }, ...rest];
}

/** A program word that expands one variable the file sets: as written, and what it runs. */
export interface VariableProgramUse {
  readonly written: string;
  readonly program: VariableProgram;
  /**
   * Whether the program is a value that a hole of the script gives (a workflow matrix value),
   * which the tool does not edit where it is set: the use gets a step instead.
   */
  readonly isHoleValue?: boolean;
  /**
   * What the value runs where the shell that reads the command expands it and splits it into
   * words, when that differs from `program` (ADR-048, eighteenth review): only its first command
   * runs there (`cd . && npx …`). `program` is what it runs where an earlier layer puts its text
   * into the script as code (eval, `sh -c`, a make reference, a workflow expression).
   */
  readonly asWords?: VariableProgram;
}

/**
 * A whole word that expands one variable the file sets: as written, the value it gets, and the
 * reader that splits that value into words as the file's commands are split.
 */
export interface VariableReference {
  readonly written: string;
  readonly value: string;
  readonly reader: CommandReader;
  /**
   * Why the run may give the variable other text than `value`, when it may (open): a workflow
   * expression in it reads an input, a matrix or a secret, whose value `value` holds only as a
   * default or not at all; a Makefile value keeps one from the environment or the command line
   * (`?=`), or a computed part (make-chains.ts `isOpenChain`). Such a value may hold old flags,
   * which the policy decides in one place (shell-policy/word-knowledge.ts).
   */
  readonly open?: OpenReason;
  /**
   * Whether the variable is set wherever the word runs, perhaps to "": `${NAME-word}` then never
   * gives its word (a Dockerfile `ARG GEN=`, round 20).
   */
  readonly isAlwaysSet?: boolean;
  /**
   * The values the word may get, one for each definition that may reach it, where the reader
   * knows them apart; `value` joins them. A word that glues the variable to other text
   * (`${F}t`) reads each on its own (shell-policy/word-knowledge.ts).
   */
  readonly alternatives?: readonly string[];
  /**
   * Where the file writes the values that may reach the word, where the reader knows them (a
   * Makefile's assignments), so a rule that keeps a value whole finds its renames there.
   */
  readonly valueSpans?: readonly Span[];
}

/** The texts a word can be once a tool fills its holes, or open where the run decides one. */
export type HoleTexts =
  { readonly kind: "texts"; readonly texts: readonly string[] } | { readonly kind: "open" };

/** The texts of a word's holes, where the tool knows them all. */
export const holeTextsOf = (hole: HoleTexts | undefined): readonly string[] | undefined =>
  hole?.kind === "texts" ? hole.texts : undefined;

/**
 * The variables of a file as its commands use them. A program word can run the generator through
 * a variable (`$(OAT)` in a Makefile with `OAT := openapi-typescript`): the variable's value is
 * migrated where it is set, the flags after it where it is used. An argument can expand a
 * variable that holds flags (`$(FLAGS)` with `FLAGS := -it`); the variable may serve other
 * commands too, so its old flags are reported, not changed.
 */
export interface FileVariables {
  /** What a program word runs through a variable, or undefined when it expands none. */
  programAt(program: ShellWord): VariableProgramUse | undefined;
  referenceAt(word: ShellWord): VariableReference | undefined;
  /**
   * What a tool fills the holes of a word with (a workflow matrix): the texts the word can be,
   * or open where a hole reads a value the run decides (`fromJSON` of a job output, an input);
   * undefined when no hole of the word has values the tool reads.
   */
  holeAt?(word: ShellWord): HoleTexts | undefined;
  /**
   * The one value of the variable that a word expands as a whole, when exactly one definition
   * of the file sets it, to plain text; else undefined, and the value may be any text.
   */
  singleValueAt?(word: ShellWord): string | undefined;
  /**
   * The variable a word reads as the shell starts, where the CI tool fills it before the shell
   * runs (`${{ env.FLAGS }}`): what the earlier steps left, not what the text sets.
   */
  startNameAt?(word: ShellWord): string | undefined;
  /**
   * Whether the shell splits a word at field separators the tool does not follow (a text that
   * sets IFS): a whole variable there may hold the spec and flags, not one argument.
   */
  splitsAt?(word: ShellWord): boolean;
  /**
   * Whether the tool that fills a word gives several words for it, which the reader does not
   * count: the prerequisites of a make rule, the files a pattern matches (recipe-lists.ts).
   */
  givesList?(word: ShellWord): boolean;
}

export const NO_VARIABLES: FileVariables = {
  programAt: () => undefined,
  referenceAt: () => undefined,
};

const PATH_SEPARATOR = "/";
const BIN_FOLDER = "/.bin/";

/**
 * Whether a program word names the generator by its old name: the name, or the bin of the
 * package (`node_modules/.bin/openapi-typescript`), which the migration renames as it renames the
 * name. Another path (`/usr/local/bin/openapi-typescript`) keeps the old program.
 */
function namesGenerator(word: ShellWord): boolean {
  const { path, suffix } = programPath(word);
  if (path.includes(PATH_SEPARATOR)) {
    return path.endsWith(`${BIN_FOLDER}${GENERATOR_COMMAND}${suffix}`);
  }
  return packageReference(path.slice(0, path.length - suffix.length)).name === GENERATOR_COMMAND;
}

/**
 * Whether a command runs the generator by its old name, so a variable set to it holds the
 * generator command.
 */
export function runsGenerator(command: ShellCommand): boolean {
  const words = withoutRecipePrefix(command);
  const { program } = commandRoles(words);
  const word = program === undefined ? undefined : words[program];
  return word !== undefined && namesGenerator(word);
}

/**
 * The offsets of the sets of a variable that may give its value at an offset of a text
 * (shell-policy/variable-reach.ts), with `OUTSIDE_VALUE` where the value it has from outside the
 * text (the file's variables, the environment) may reach, or undefined where code the tool does
 * not read may give it.
 */
export type ReachingSets = (name: string, offset: number) => readonly number[] | undefined;

/** The offset that stands for the value from outside the text among the reaching sets. */
export const OUTSIDE_VALUE = -1;
