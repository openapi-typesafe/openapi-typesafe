import {
  appendsOwnGenerator,
  isAfterValue,
  knownProgramSetters,
  placedAssignments,
} from "./appended-assignments.js";
import { type CommandReader, memoizedReader } from "./command-readers.js";
import {
  type FileVariables,
  OUTSIDE_VALUE,
  type ReachingSets,
  type VariableProgramUse,
} from "./file-variables.js";
import { inputAssignments } from "./input-assignments.js";
import { wholeWordExpansion, wordExpansions } from "./parameter-expansions.js";
import { expandedName, reachedVariables, type TextReach } from "./reached-variables.js";
import { argumentAssignments, isArrayAssignment } from "./shell-assignments.js";
import { commandsSetFieldSeparator } from "./shell-policy/open-names.js";
import {
  alwaysSetNames,
  programDefinitions,
  runsExpression,
  type VariableDefinition,
  valueDefinition,
} from "./shell-value-definitions.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";
import { sourcedUse } from "./sourced-programs.js";
import { definitionsAsWords, type VariableProgram, variablePrograms } from "./variable-programs.js";
import { isWholeExpression } from "./workflow-expressions.js";

export type { VariableDefinition } from "./shell-value-definitions.js";

/** The values of each name, in order, and joined with a space as one text. */
function namedValues(definitions: readonly VariableDefinition[]) {
  // The values of a name are joined once at the end: joining at each one copied the text so far.
  const parts = new Map<string, string[]>();
  for (const { name, value } of definitions) {
    const named = parts.get(name) ?? [];
    named.push(value);
    parts.set(name, named);
  }
  return { parts, values: new Map([...parts].map(([name, named]) => [name, named.join(" ")])) };
}

/** The value a word reads: every value of its name, open where the run may give another. */
function referenceReader(
  { parts, values }: ReturnType<typeof namedValues>,
  open: ReadonlySet<string>,
  reader: CommandReader,
  alwaysSet: ReadonlySet<string>,
): FileVariables["referenceAt"] {
  return (word) => {
    // A word that expands no variable has no name, so no definition (not even of "") matches it.
    const name = expandedName(word.raw);
    const value = name === undefined ? undefined : values.get(name);
    if (name === undefined || value === undefined) {
      return undefined;
    }
    const alternatives = parts.get(name) ?? [value];
    const reference = { written: word.raw, value, alternatives, reader };
    const isSet = alwaysSet.has(name) ? { isAlwaysSet: true } : {};
    return open.has(name) ? { ...reference, ...isSet, isOpen: true } : { ...reference, ...isSet };
  };
}

/**
 * The variables that a file's shell commands expand: `$GEN` runs the generator when every
 * definition of `GEN` in the file sets it to the generator (see variable-programs.ts). The
 * values of one name are read as one (a workflow, a job and a step `env`), since any of them can
 * reach a command.
 */
export function shellVariables(
  definitions: readonly VariableDefinition[],
  reader: CommandReader,
): FileVariables {
  const open = new Set(definitions.filter(({ isOpen }) => isOpen === true).map(({ name }) => name));
  const single = singleValues(definitions.filter(({ name }) => !open.has(name)));
  const read = definitions.flatMap((definition) => programDefinitions(definition, reader));
  const programs = variablePrograms(read);
  const asWords = variablePrograms(definitionsAsWords(read));
  // A word that expands no variable has no name, so no definition (not even of "") matches it.
  const nameAt = (word: ShellWord): string | undefined => expandedName(word.raw);
  return {
    programAt: (program) => {
      const name = nameAt(program);
      const found = name === undefined ? undefined : programs.get(name);
      return found === undefined
        ? undefined
        : withWords({ written: program.raw, program: found }, asWords.get(name ?? ""));
    },
    referenceAt: referenceReader(
      namedValues(definitions),
      open,
      reader,
      alwaysSetNames(definitions),
    ),
    singleValueAt: (word) => {
      const name = nameAt(word);
      return name === undefined ? undefined : single.get(name);
    },
  };
}

/** An expansion or a command substitution in a value: its text is not known here. */
const EXPANDING_RE = /[$`]/;

/**
 * The names that exactly one definition sets, to text with no expansion: the one value each
 * can have. A name set twice, appended to, or set from outside may have any value.
 */
function singleValues(definitions: readonly VariableDefinition[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const { name } of definitions) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const plain = definitions.filter(
    (definition) =>
      counts.get(definition.name) === 1 &&
      definition.isAppended !== true &&
      definition.isAfterOutside !== true &&
      !EXPANDING_RE.test(definition.value),
  );
  return new Map(plain.map(({ name, value }) => [name, value]));
}

/** A use with what it runs as words, kept only where that differs from what it runs as code. */
function withWords(use: VariableProgramUse, asWords: VariableProgram | undefined) {
  const { asWords: _known, ...rest } = use;
  return asWords === undefined || asWords === use.program ? rest : { ...rest, asWords };
}

/** What two answers for one program word say together: one program, or not only the generator. */
function combinedUse(
  left: VariableProgramUse | undefined,
  right: VariableProgramUse | undefined,
): VariableProgramUse | undefined {
  if (left === undefined || right === undefined) {
    return left ?? right;
  }
  const program = joinedProgram(left.program, right.program);
  const words = joinedProgram(left.asWords ?? left.program, right.asWords ?? right.program);
  return withWords({ ...left, program }, words);
}

/**
 * The variables that `${NAME:=word}` and `${NAME=word}` set: the word when the variable is unset,
 * else the value it had, which comes from outside the text.
 */
function assignedByExpansions(commands: readonly ShellCommand[]): VariableDefinition[] {
  return commands
    .flat()
    .flatMap((word) => wordExpansions(word.raw))
    .filter((expansion) => expansion.use === "assign")
    .flatMap(({ name, text }) => [
      { name, value: text },
      { name, value: "" },
    ]);
}

const DOUBLE_QUOTE = '"';

/** The definitions of a text's own assignments that set a program the tool reads. */
function assignedDefinitions(
  placed: ReturnType<typeof placedAssignments>,
  reader: CommandReader,
): VariableDefinition[] {
  const setters = knownProgramSetters(placed, reader);
  return placed.flatMap((entry): VariableDefinition[] => {
    const { assignment } = entry;
    if (isArrayAssignment(assignment) || !setters.has(entry)) {
      return [];
    }
    const { name, value } = assignment;
    return appendsOwnGenerator(entry, reader)
      ? [{ name, value, isAfterOutside: true }]
      : [{ name, value, isAppended: isAfterValue(entry) }];
  });
}

/**
 * The variables of a file (a workflow `env`, a Makefile) and those that its shell commands set
 * themselves (`GEN="npx openapi-typescript"; $GEN a.yaml -it`), read as one: a name both set
 * runs the generator only when both say so, as for the definitions of one file. A use reads the
 * sets that reach it, and the file's value where that reaches it too (reached-variables.ts).
 */
export function withShellAssignments(
  commands: readonly ShellCommand[],
  file: FileVariables,
  reader: CommandReader,
  reach: TextReach,
): FileVariables {
  // With IFS set, an unquoted expansion splits a value at separators the tool does not follow,
  // so no value the text sets is known (ADR-048, twentieth review): each is read from the run.
  const isSplitOpen = commandsSetFieldSeparator(commands);
  const placed = isSplitOpen ? [] : placedAssignments(commands);
  const assigned = assignedDefinitions(placed, reader);
  // A variable a builtin reads from input (`read -r G <<< …`) gets its value at run time.
  const fromInput = commands
    .flatMap(inputAssignments)
    .map((name) => ({ name, value: "", isAfterOutside: true }));
  const definitions = [...assigned, ...assignedByExpansions(commands), ...fromInput];
  const all = shellVariables(definitions, memoizedReader(reader));
  // `env FLAGS=x sh -c …` gives the second shell a value that only its reach reads.
  const given = commands
    .flatMap(argumentAssignments)
    .map((assignment) => ({ assignment, place: undefined }));
  const own = reachedVariables(all, [...placed, ...given], { ...reach, reader, outside: file });
  // Only a text whose earlier texts leave IFS asks: the reach of a name walks the function calls.
  const isSourcedSplit = reach.isSplitOutside === true ? sourcedSplit(reach.reaching) : () => false;
  const splitsAt = (word: ShellWord) =>
    (isSplitOpen && !word.raw.startsWith(DOUBLE_QUOTE)) || isSourcedSplit(word);
  return {
    programAt: (program) =>
      sourcedUse(program, own, reach.reaching, (text) => wordProgram(text, reader)) ??
      combinedUse(all.programAt(program), file.programAt(program)),
    referenceAt: (word) => (isSourcedSplit(word) ? undefined : own.referenceAt(word)),
    holeValuesAt: (word) => file.holeValuesAt?.(word),
    isOpenHoleAt: (word) => file.isOpenHoleAt?.(word) === true,
    splitsAt,
    singleValueAt: (word) => own.singleValueAt?.(word),
  };
}

/** The shell's field separators, the variable an unquoted expansion splits at. */
export const FIELD_SEPARATOR = "IFS";

/**
 * Whether a sourced file's set of IFS reaches an unquoted word (offsets below OUTSIDE_VALUE): it
 * splits the word's value there, so that value is read from the run (ADR-048, twenty-first
 * review).
 */
const sourcedSplit =
  (reaching: ReachingSets) =>
  (word: ShellWord): boolean =>
    !word.raw.startsWith(DOUBLE_QUOTE) &&
    reaching(FIELD_SEPARATOR, word.start)?.some((offset) => offset < OUTSIDE_VALUE) === true;

/** Two programs as one: the same, or not only the generator when they differ. */
const joinedProgram = (left: VariableProgram, right: VariableProgram): VariableProgram =>
  left === right ? left : "generator-or-other";

/**
 * What the word of an expansion runs as a command line: a workflow expression in it
 * (`${GEN:-${{ inputs.gen }}}`) is a value that the run decides, so it may be either.
 */
function wordProgram(text: string, reader: CommandReader): VariableProgram {
  const commands = reader.commands(text);
  if (commands.some(runsExpression)) {
    return "generator-or-other";
  }
  const definition = valueDefinition("", text, commands);
  // A word whose two readings differ may be read either way at the uses this reaches.
  if (definition.kind !== "command" || definition.runsGeneratorAsWords !== undefined) {
    return "generator-or-other";
  }
  return definition.runsGenerator ? "generator" : "other";
}

/**
 * What a program word that is one expansion with a word runs (`npx ${GEN:-openapi-typescript}`,
 * `"${GEN:-npx openapi-typescript}" a.yaml`): its word, or the variable's value, which the
 * variables of the text know or which comes from outside it. A variable that no definition the
 * tool reads sets may run the generator, as an unread `$GEN` may.
 */
function expansionUse(
  word: ShellWord,
  variables: FileVariables,
  reader: CommandReader,
): VariableProgramUse | undefined {
  const expansion = wholeWordExpansion(word.raw);
  if (expansion === undefined) {
    return undefined;
  }
  const programOf = (name: string): VariableProgram =>
    variables.programAt({ ...word, raw: `$${name}` })?.program ?? "generator-or-other";
  const target = expandedName(expansion.text.trim());
  const own = target === undefined ? wordProgram(expansion.text, reader) : programOf(target);
  // A default (`${GEN:-x}`) of a variable known to be empty (`ARG GEN` with no value, ADR-048
  // twenty-first review) is its word alone; an alternative gives its word only when it is set.
  const reference = variables.referenceAt({ ...word, raw: `$${expansion.name}` });
  const isEmpty = reference !== undefined && reference.isOpen !== true && reference.value === "";
  // A variable that every run sets never gives `${GEN-x}` its word (round 20): `ARG GEN=`.
  const isWordUnused =
    reference?.isAlwaysSet === true && !expansion.isNullTest && expansion.use !== "alternative";
  if (isWordUnused) {
    return { written: word.raw, program: programOf(expansion.name) };
  }
  if (isEmpty && expansion.use !== "alternative") {
    return { written: word.raw, program: own };
  }
  const variable = expansion.use === "alternative" ? "other" : programOf(expansion.name);
  return { written: word.raw, program: joinedProgram(own, variable) };
}

/** The variables with the program words that are expansions with a word. */
export function withWordExpansions(variables: FileVariables, reader: CommandReader): FileVariables {
  return {
    programAt: (program) =>
      variables.programAt(program) ?? expansionUse(program, variables, reader),
    referenceAt: (word) => variables.referenceAt(word),
    holeValuesAt: (word) => variables.holeValuesAt?.(word),
    isOpenHoleAt: (word) => variables.isOpenHoleAt?.(word) === true,
    splitsAt: (word) => variables.splitsAt?.(word) === true,
    singleValueAt: (word) => variables.singleValueAt?.(word),
  };
}

/**
 * A program word that expands one shell variable as a whole: `$GEN`, `${GEN}`, a bash array
 * `"${GEN[@]}"`, and in a Makefile recipe `$$GEN`.
 */
const VARIABLE_NAME = "[A-Za-z_][A-Za-z0-9_]*";
const VARIABLE_WORD_RE = new RegExp(
  `^"?\\$\\$?(?:${VARIABLE_NAME}|\\{${VARIABLE_NAME}(?:\\[[^\\]]*\\])?\\})"?$`,
);

/**
 * The variables with the program words that expand a variable no definition the tool reads sets:
 * one set by another `script` item, through `$GITHUB_ENV`, by a recipe line, as an array or
 * outside the file, and a workflow expression (`${{ inputs.gen }}`), whose value the run gives.
 * It may run the generator, so the old flags after it are reported, not kept without a word.
 */
export function withUnreadVariables(variables: FileVariables): FileVariables {
  return {
    programAt: (program) =>
      variables.programAt(program) ??
      (VARIABLE_WORD_RE.test(program.raw) || isWholeExpression(program.raw)
        ? { written: program.raw, program: "generator-or-other" }
        : undefined),
    referenceAt: (word) => variables.referenceAt(word),
    holeValuesAt: (word) => variables.holeValuesAt?.(word),
    isOpenHoleAt: (word) => variables.isOpenHoleAt?.(word) === true,
    splitsAt: (word) => variables.splitsAt?.(word) === true,
    singleValueAt: (word) => variables.singleValueAt?.(word),
  };
}
