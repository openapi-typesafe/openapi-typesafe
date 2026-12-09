import type { CommandReader } from "./command-readers.js";
import { commandRoles } from "./command-roles.js";
import { runsGenerator } from "./file-variables.js";
import { type WordExpansion, wholeWordExpansion } from "./parameter-expansions.js";
import { expandedName } from "./reached-variables.js";
import { lexShell } from "./shell-lexer/shell-lexer.js";
import { commandStart, type ShellCommand } from "./shell-word-parts.js";
import type { ProgramDefinition } from "./variable-programs.js";
import { isWholeExpression } from "./workflow-expressions.js";

/**
 * What the definitions of shell variables set, as programs (variable-programs.ts): a reference
 * to another variable, a command read two ways (as code and as the words the shell splits), or
 * a value the run decides.
 */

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
export function runsExpression(command: ShellCommand): boolean {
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
 * Whether a value runs the generator. Where the shell that reads a command expands the value
 * (`$CMD a.yaml`), it only splits it into words, so only its first command runs and the operators
 * after it are its literal arguments (`cd . && npx openapi-typescript`), while where an earlier
 * layer puts its text into the script (an `eval "$CMD …"`, `sh -c`, a make reference) each of its
 * commands runs (ADR-048, seventeenth and eighteenth reviews). The definition keeps both
 * readings, and each use reads the one its place gives (`VariableProgramUse.asWords`).
 */
export function valueDefinition(
  name: string,
  text: string,
  commands: readonly ShellCommand[],
): ProgramDefinition {
  const asCode = commands.some(runsGenerator);
  const asWords = hasOperator(text) ? runsFirst(commands) : asCode;
  return asWords === asCode
    ? { name, kind: "command", runsGenerator: asCode }
    : { name, kind: "command", runsGenerator: asCode, runsGeneratorAsWords: asWords };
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
export function programDefinitions(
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
  const own =
    expansion === undefined
      ? [textDefinition(name, value, reader)]
      : expansionDefinitions(name, expansion, reader);
  // An open value (a Dockerfile `ARG` default that `--build-arg` replaces) may run any program
  // at the run, as a make `?=` may (ADR-048, nineteenth review). It matters only where the
  // default runs the generator: renamed with its flags, a build that sets another program would
  // get the new flags. A default of another program is read as any value from outside is.
  const isGenerator = own.some(
    (one) => one.kind === "command" && (one.runsGenerator || one.runsGeneratorAsWords === true),
  );
  return definition.isOpen === true && isGenerator ? [...own, { name, kind: "run-time" }] : own;
}
