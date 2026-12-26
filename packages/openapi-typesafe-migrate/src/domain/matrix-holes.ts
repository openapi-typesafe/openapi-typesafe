import type { DocumentPath, DocumentValue } from "./config-documents.js";
import { type FileVariables, runsGenerator } from "./file-variables.js";
import {
  type JobMatrix,
  jobMatrices,
  type MatrixLayout,
  OPEN_MATRIX_VALUE,
} from "./job-matrices.js";
import { decidingWitnesses, mayHoldGenerator, type WordPart } from "./matrix-witnesses.js";
import { namesGeneratorPart } from "./package-names.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import type { ShellWord } from "./shell-word-parts.js";

/**
 * The uses of a job's matrix values in its commands (job-matrices.ts): a word that reads a value
 * by its key (`${{ matrix.tool }}`, GitLab `$TOOL`) can be any value the job lists for the key.
 * Where a value would make the program the generator, the use gets a step and the flags after it
 * are left to the user, as after a program that may be the generator or another.
 */

/** How the commands of a CI file kind read a matrix value. */
export interface MatrixReferences {
  /** A reference to a value, found anywhere in a word (a global expression). */
  readonly pattern: RegExp;
  /** The key that a match of the pattern reads. */
  readonly keyOf: (match: RegExpExecArray) => string;
  /**
   * Whether a reference to a key the job does not list stays in the word as written: a shell
   * variable the shell expands later (GitLab), not a value the runner puts there (GitHub).
   */
  readonly isUnlistedKept: boolean;
}

/** How a CI file kind writes the matrices of its jobs and reads their values. */
export interface MatrixFormat {
  readonly layout: MatrixLayout;
  readonly references: MatrixReferences;
}

/**
 * The most combinations of values that one word is read with as texts: the count grows as the
 * product of the value counts of its references, which is exponential in their number
 * (ADR-048). Past it the word is also read with one combination for each old flag and original
 * package that any combination holds (matrix-witnesses.ts), so those readers decide exactly as
 * all combinations would; a program word that any combination may make the generator gets a
 * step, which is the one thing the cut changes.
 */
const MAX_COMBINATIONS = 64;

/** The texts a word can be, and whether the values were too many to read them all. */
interface WordTexts {
  readonly texts: readonly string[];
  readonly isCut: boolean;
  /** Whether combinations left unread may make the word the generator. */
  readonly isGenerator: boolean;
  /** Whether a hole reads a value the run decides (job-matrices.ts `OPEN_MATRIX_VALUE`). */
  readonly isOpen: boolean;
}

/** A reference of a word that the matrix fills: where it is, its key and its values. */
interface FilledReference {
  readonly start: number;
  readonly end: number;
  readonly key: string;
  readonly values: readonly string[];
}

/** The references of a word that the matrix fills, with the values of each. */
function filledReferences(raw: string, matrix: JobMatrix, references: MatrixReferences) {
  return [...raw.matchAll(references.pattern)]
    .map((match): FilledReference => {
      const key = references.keyOf(match);
      const end = match.index + match[0].length;
      return { start: match.index, end, key, values: matrix(key) };
    })
    .filter(({ values }) => !references.isUnlistedKept || values.length > 0);
}

/**
 * The values of each key of a word, one choice for all of its holes, at most MAX_COMBINATIONS
 * choices; and whether more were left out.
 */
function keyChoices(filled: readonly FilledReference[]) {
  const keys = new Map(filled.map(({ key, values }) => [key, values]));
  let choices: ReadonlyMap<string, string>[] = [new Map()];
  let isCut = false;
  for (const [key, values] of keys) {
    choices = choices.flatMap((chosen) =>
      values.map((value) => new Map([...chosen, [key, value]])),
    );
    isCut ||= choices.length > MAX_COMBINATIONS;
    choices = choices.slice(0, MAX_COMBINATIONS);
  }
  return { choices, isCut };
}

/** The text of a word with each filled reference replaced by its key's chosen value. */
function filledText(
  raw: string,
  filled: readonly FilledReference[],
  chosen: ReadonlyMap<string, string>,
) {
  let text = "";
  let copied = 0;
  for (const { start, end, key } of filled) {
    text += `${raw.slice(copied, start)}${chosen.get(key) ?? ""}`;
    copied = end;
  }
  return `${text}${raw.slice(copied)}`;
}

/** The texts a word can be, with each reference that the matrix fills replaced by each value. */
function wordTexts(
  raw: string,
  matrix: JobMatrix,
  references: MatrixReferences,
): WordTexts | undefined {
  const filled = filledReferences(raw, matrix, references);
  if (filled.length === 0) {
    return undefined;
  }
  // A value the run decides is not proven to be the generator, so a program word it fills gets
  // no step (ADR-048, "Fail closed", stage b): a step stands only where a text names the old
  // package. The flags after a named generator still treat the hole as unseen flags.
  if (filled.some(({ values }) => values.includes(OPEN_MATRIX_VALUE))) {
    return { texts: [], isCut: false, isGenerator: false, isOpen: true };
  }
  const parts = wordParts(raw, filled);
  const { choices, isCut } = keyChoices(filled);
  const read = choices.map((chosen) => filledText(raw, filled, chosen));
  const values = filled.flatMap((reference) => reference.values);
  const witnesses = isCut ? decidingWitnesses(parts) : [];
  const isGenerator = isCut && (mayHoldGenerator(parts) || values.some(namesGeneratorPart));
  return { texts: [...new Set([...read, ...witnesses])], isCut, isGenerator, isOpen: false };
}

/** A word as plain text and the holes the matrix fills. */
function wordParts(raw: string, filled: readonly FilledReference[]): WordPart[] {
  const parts: WordPart[] = [];
  let copied = 0;
  for (const { start, end, key, values } of filled) {
    parts.push({ kind: "text", text: raw.slice(copied, start) }, { kind: "hole", key, values });
    copied = end;
  }
  parts.push({ kind: "text", text: raw.slice(copied) });
  return parts;
}

/** Whether a program word that `text` writes runs the generator. */
const runsAsProgram = (text: string): boolean => {
  const [command] = PARSED_COMMAND_READER.commands(text);
  return command !== undefined && runsGenerator(command);
};

/** The texts a word can be, and whether one of them, as a program word, runs the generator. */
interface MatrixWord extends WordTexts {
  readonly runsGenerator: () => boolean;
}

/** The texts each word can be with the values of one matrix, read once per word. */
export type MatrixWords = (raw: string) => MatrixWord | undefined;

/** A word's texts, with the question whether they run the generator answered once. */
function withRunAnswer(read: WordTexts): MatrixWord {
  let isRun: boolean | undefined;
  const runsGenerator = () => {
    isRun ??= read.isGenerator || read.texts.some(runsAsProgram);
    return isRun;
  };
  return { ...read, runsGenerator };
}

/**
 * The words of one matrix: each is read once, however many commands of its jobs hold it, and
 * whether it runs the generator is asked once (each job's commands ask it again).
 */
export function matrixWords(matrix: JobMatrix, references: MatrixReferences): MatrixWords {
  const known = new Map<string, MatrixWord | undefined>();
  return (raw) => {
    if (!known.has(raw)) {
      const read = wordTexts(raw, matrix, references);
      known.set(raw, read === undefined ? undefined : withRunAnswer(read));
    }
    return known.get(raw);
  };
}

/**
 * The variables with the matrix of a job: a program word that a matrix value can make the
 * generator is a value that a hole gives (`isHoleValue`), so its use gets a step.
 */
export function withMatrixValues(variables: FileVariables, words: MatrixWords): FileVariables {
  return {
    programAt: (program: ShellWord) => {
      const read = words(program.raw);
      if (read === undefined || !read.runsGenerator()) {
        return variables.programAt(program);
      }
      return { written: program.raw, program: "generator-or-other", isHoleValue: true };
    },
    referenceAt: (word) => variables.referenceAt(word),
    // An open hole has no list of values: the word is read as a variable the run gives.
    holeAt: (word) => {
      const read = words(word.raw);
      if (read === undefined) {
        return undefined;
      }
      return read.isOpen ? { kind: "open" } : { kind: "texts", texts: read.texts };
    },
  };
}

/**
 * The variables of each place with the matrix of its job, for a file kind that has matrices.
 * The jobs that share a matrix share its words.
 */
export function matrixVariables(
  values: readonly DocumentValue[],
  format: MatrixFormat | undefined,
): (variables: FileVariables, path: DocumentPath) => FileVariables {
  if (format === undefined) {
    return (variables) => variables;
  }
  const matrices = jobMatrices(values, format.layout);
  const words = new Map<JobMatrix, MatrixWords>();
  return (variables, path) => {
    const matrix = matrices(path);
    const found = words.get(matrix) ?? matrixWords(matrix, format.references);
    words.set(matrix, found);
    return withMatrixValues(variables, found);
  };
}
