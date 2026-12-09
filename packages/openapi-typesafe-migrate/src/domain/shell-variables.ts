import {
  appendsOwnGenerator,
  isAfterValue,
  knownProgramSetters,
  placedAssignments,
} from "./appended-assignments.js";
import { type CommandReader, memoizedReader } from "./command-readers.js";
import { commandRoles } from "./command-roles.js";
import { type FileVariables, runsGenerator, type VariableProgramUse } from "./file-variables.js";
import { inputAssignments } from "./input-assignments.js";
import { type WordExpansion, wholeWordExpansion, wordExpansions } from "./parameter-expansions.js";
import { expandedName, reachedVariables, type TextReach } from "./reached-variables.js";
import { argumentAssignments, isArrayAssignment } from "./shell-assignments.js";
import { lexShell } from "./shell-lexer/shell-lexer.js";
import { commandStart, type ShellCommand, type ShellWord } from "./shell-word-parts.js";
import { sourcedUse } from "./sourced-programs.js";
import {
  type ProgramDefinition,
  type VariableProgram,
  variablePrograms,
} from "./variable-programs.js";
import { isWholeExpression } from "./workflow-expressions.js";

/**
 * A shell variable as a file sets it: its name and its value, read as shell text. An appended
 * value (`G+=" -it"`) sets no program of its own: the variable keeps the one it has. A command
 * appended to a value from outside the text (`G+="npx openapi-typescript"`) runs after whatever
 * that value is, so the run decides the program.
 */
export interface VariableDefinition {
  readonly name: string;
  readonly value: string;
  readonly isAppended?: boolean;
  readonly isAfterOutside?: boolean;
  /** Whether the run may give the name other text (a Docker `ARG` default `--build-arg` sets). */
  readonly isOpen?: boolean;
}

/**
 * Whether a command's program is a workflow expression (`${{ vars.GEN || 'npx …' }} a.yaml`):
 * the run puts its value there, so it may be the generator or another program.
 */
function runsExpression(command: ShellCommand): boolean {
  const { program } = commandRoles(command);
  const word = program === undefined ? undefined : command[program];
  return word !== undefined && isWholeExpression(word.raw);
}

/** Whether a shell text has an operator between its words (`&&`, `;`, `|`, a line break). */
const hasOperator = (text: string): boolean =>
  lexShell({ text, holes: [] }).tokens.some((token) => token.kind === "operator");

/** Whether the first command of a text, which the shell runs when it splits it, is a generator. */
function runsFirst(commands: readonly ShellCommand[]): boolean {
  const starts = commands.map(commandStart).filter((start) => start >= 0);
  const first = commands.find((command) => commandStart(command) === Math.min(...starts));
  return first !== undefined && runsGenerator(first);
}

/**
 * Whether a value runs the generator as a program word (`$CMD a.yaml`), or not, or either. The
 * shell only splits the value into words there, so only its first command runs and the operators
 * after it are its literal arguments (`cd . && npx openapi-typescript`), while an `eval` of it
 * runs each of its commands (ADR-048, seventeenth review). Where the two readings differ, the
 * use decides: the run decides, which gives the use a step.
 */
function valueDefinition(name: string, text: string, commands: readonly ShellCommand[]) {
  const asCode = commands.some(runsGenerator);
  const asWords = hasOperator(text) ? runsFirst(commands) : asCode;
  return asWords === asCode
    ? ({ name, kind: "command", runsGenerator: asCode } as const)
    : ({ name, kind: "run-time" } as const);
}

/**
 * What a text sets a variable to: a reference to one variable, a command, or a value that the
 * run decides, when a program of it is a workflow expression. The literals of the expression
 * are commands of the text too, so they must not make it the generator alone.
 */
function textDefinition(name: string, text: string, reader: CommandReader): ProgramDefinition {
  const target = expandedName(text.trim());
  if (target !== undefined) {
    return { name, kind: "reference", target };
  }
  const commands = reader.commands(text);
  return commands.some(runsExpression)
    ? { name, kind: "run-time" }
    : valueDefinition(name, text, commands);
}

/**
 * What a value that is one expansion with a word (`GEN="${GEN:-npx openapi-typescript}"`) can
 * set: the word, or the variable's own value. The variable's value before the assignment, and
 * the value of an alternative's unset variable, come from outside the text: another program.
 */
function expansionDefinitions(
  name: string,
  expansion: WordExpansion,
  reader: CommandReader,
): ProgramDefinition[] {
  const word = textDefinition(name, expansion.text, reader);
  const isOutside = expansion.use === "alternative" || expansion.name === name;
  const variable: ProgramDefinition = isOutside
    ? { name, kind: "command", runsGenerator: false }
    : { name, kind: "reference", target: expansion.name };
  return [word, variable];
}

/** A definition as the programs it can set: references to variables, or commands. */
function programDefinitions(
  definition: VariableDefinition,
  reader: CommandReader,
): ProgramDefinition[] {
  const { name, value } = definition;
  if (definition.isAfterOutside === true) {
    return [{ name, kind: "run-time" }];
  }
  if (definition.isAppended === true) {
    return [{ name, kind: "no-program" }];
  }
  const expansion = wholeWordExpansion(value.trim());
  return expansion === undefined
    ? [textDefinition(name, value, reader)]
    : expansionDefinitions(name, expansion, reader);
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
  // The values of a name are joined once at the end: joining at each one copied the text so far.
  const parts = new Map<string, string[]>();
  for (const { name, value } of definitions) {
    const named = parts.get(name) ?? [];
    named.push(value);
    parts.set(name, named);
  }
  const values = new Map([...parts].map(([name, named]) => [name, named.join(" ")]));
  const open = new Set(definitions.filter(({ isOpen }) => isOpen === true).map(({ name }) => name));
  const single = singleValues(definitions.filter(({ name }) => !open.has(name)));
  const programs = variablePrograms(
    definitions.flatMap((definition) => programDefinitions(definition, reader)),
  );
  // A word that expands no variable has no name, so no definition (not even of "") matches it.
  const nameAt = (word: ShellWord): string | undefined => expandedName(word.raw);
  return {
    programAt: (program) => {
      const name = nameAt(program);
      const found = name === undefined ? undefined : programs.get(name);
      return found === undefined ? undefined : { written: program.raw, program: found };
    },
    referenceAt: (word) => {
      const name = nameAt(word);
      const value = name === undefined ? undefined : values.get(name);
      if (value === undefined) {
        return undefined;
      }
      const alternatives = parts.get(name ?? "") ?? [value];
      const reference = { written: word.raw, value, alternatives, reader };
      return name !== undefined && open.has(name) ? { ...reference, isOpen: true } : reference;
    },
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

/** What two answers for one program word say together: one program, or not only the generator. */
function combinedUse(
  left: VariableProgramUse | undefined,
  right: VariableProgramUse | undefined,
): VariableProgramUse | undefined {
  if (left === undefined || right === undefined) {
    return left ?? right;
  }
  return left.program === right.program ? left : { ...left, program: "generator-or-other" };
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
  const placed = placedAssignments(commands);
  const setters = knownProgramSetters(placed, reader);
  const assigned = placed.flatMap((entry): VariableDefinition[] => {
    const { assignment } = entry;
    if (isArrayAssignment(assignment) || !setters.has(entry)) {
      return [];
    }
    const { name, value } = assignment;
    return appendsOwnGenerator(entry, reader)
      ? [{ name, value, isAfterOutside: true }]
      : [{ name, value, isAppended: isAfterValue(entry) }];
  });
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
  return {
    programAt: (program) =>
      sourcedUse(program, own, reach.reaching, (text) => wordProgram(text, reader)) ??
      combinedUse(all.programAt(program), file.programAt(program)),
    referenceAt: (word) => own.referenceAt(word),
    holeValuesAt: (word) => file.holeValuesAt?.(word),
    isOpenHoleAt: (word) => file.isOpenHoleAt?.(word) === true,
    singleValueAt: (word) => own.singleValueAt?.(word),
  };
}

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
  if (definition.kind === "run-time") {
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
  // An alternative gives its word only when the variable is set, and nothing else.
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
    singleValueAt: (word) => variables.singleValueAt?.(word),
  };
}
