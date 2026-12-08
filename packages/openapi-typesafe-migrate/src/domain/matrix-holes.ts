import type { DocumentPath, DocumentValue } from "./config-documents.js";
import { type FileVariables, runsGenerator } from "./file-variables.js";
import { type JobMatrix, jobMatrices, type MatrixLayout } from "./job-matrices.js";
import { FLAG_RENAMES, namesGeneratorPart, namesOriginalPackage } from "./package-names.js";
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
 * The most combinations of values that one word is read with: the count grows as the product of
 * the value counts of its references, which is exponential in their number (ADR-048). Past it
 * the word is also read as one text that holds all values (summaryText), so the flags and
 * folders decide as all combinations would, and a word whose values may name the generator
 * gets a step: the cut never gives a rename or a block that the whole reading would not.
 */
const MAX_COMBINATIONS = 64;

/** The texts a word can be, and whether the values were too many to read them all. */
interface WordTexts {
  readonly texts: readonly string[];
  readonly isCut: boolean;
  /** The values of the keys the word reads. */
  readonly values: readonly string[];
}

/** The references of a word that the matrix fills, with the values of each. */
function filledReferences(raw: string, matrix: JobMatrix, references: MatrixReferences) {
  return [...raw.matchAll(references.pattern)]
    .map((match) => ({ match, values: matrix(references.keyOf(match)) }))
    .filter(({ values }) => !references.isUnlistedKept || values.length > 0);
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
  let texts = [""];
  let copied = 0;
  let isCut = false;
  for (const { match, values } of filled) {
    const before = raw.slice(copied, match.index);
    texts = texts.flatMap((text) => values.map((value) => `${text}${before}${value}`));
    isCut ||= texts.length > MAX_COMBINATIONS;
    texts = texts.slice(0, MAX_COMBINATIONS);
    copied = match.index + match[0].length;
  }
  const values = filled.flatMap((reference) => reference.values);
  const read = texts.map((text) => `${text}${raw.slice(copied)}`);
  const summary = isCut ? summaryText(filled) : "";
  return { texts: summary === "" ? read : [...read, summary], isCut, values };
}

const BLANKS_RE = /\s+/;
const VALUE_SEPARATOR = "=";
const WORD_SEPARATOR = " ";

/** Whether a word of a value is one that the readers of hole values decide by. */
const isDecidingWord = (word: string): boolean =>
  FLAG_RENAMES.has(word.split(VALUE_SEPARATOR, 1)[0] ?? "") || namesOriginalPackage(word);

/**
 * The words of the values of the references that the readers of hole values decide by (an old
 * flag, an original package), each once: where the combinations are cut, they decide as all
 * combinations would (unknown-flag-words.ts, script-findings.ts), and a name glued from parts
 * gets a step (isUncertain). Each word is kept once, so the text stays as short as the set of
 * such words, whatever the count of values.
 */
function summaryText(filled: ReturnType<typeof filledReferences>): string {
  const words = new Set<string>();
  for (const { values } of filled) {
    for (const value of values) {
      for (const word of value.split(BLANKS_RE).filter(isDecidingWord)) {
        words.add(word);
      }
    }
  }
  return [...words].join(WORD_SEPARATOR);
}

/** Whether a program word that `text` writes runs the generator. */
const runsAsProgram = (text: string): boolean => {
  const [command] = PARSED_COMMAND_READER.commands(text);
  return command !== undefined && runsGenerator(command);
};

/** Whether values left unread may make the word the generator: some value names part of it. */
const isUncertain = (read: WordTexts): boolean =>
  read.isCut && read.values.some(namesGeneratorPart);

/** The texts each word can be with the values of one matrix, read once per word. */
export type MatrixWords = (raw: string) => WordTexts | undefined;

/** The words of one matrix: each is read once, however many commands of its jobs hold it. */
export function matrixWords(matrix: JobMatrix, references: MatrixReferences): MatrixWords {
  const known = new Map<string, WordTexts | undefined>();
  return (raw) => {
    if (!known.has(raw)) {
      known.set(raw, wordTexts(raw, matrix, references));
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
      if (read === undefined || !(read.texts.some(runsAsProgram) || isUncertain(read))) {
        return variables.programAt(program);
      }
      return { written: program.raw, program: "generator-or-other", isHoleValue: true };
    },
    referenceAt: (word) => variables.referenceAt(word),
    holeValuesAt: (word) => words(word.raw)?.texts,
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
