import type { Finding, Locate } from "./argument-findings.js";
import {
  commandLineItemFindings,
  commandLineItemsOf,
  withoutItemSteps,
} from "./command-line-items.js";
import { type CommandMigration, textFindings } from "./command-migration.js";
import { buildArgumentSteps } from "./dockerfile-build-arguments.js";
import {
  type ExecForm,
  type ExecPair,
  entrypointCommandFindings,
  entrypointPairs,
  type FormInstruction,
} from "./dockerfile-entrypoints.js";
import {
  type DockerFileSystems,
  type InstructionRun,
  instructionRuns,
} from "./dockerfile-file-systems.js";
import {
  type DockerInstruction,
  dockerInstructions,
  escapeCharacter,
} from "./dockerfile-instructions.js";
import { dockerProgramReading } from "./dockerfile-program-reading.js";
import { keptRunFindings } from "./dockerfile-run-groups.js";
import { type ShellFormScript, shellFormScripts } from "./dockerfile-scripts.js";
import { StageVariables } from "./dockerfile-stage-variables.js";
import { type DockerVariable, dockerVariables } from "./dockerfile-variables.js";
import { containerCommand } from "./entrypoint-arguments.js";
import { execFormScript } from "./exec-form-scripts.js";
import { type HeldValue, withHeldValues } from "./exported-values.js";
import type { FileVariables } from "./file-variables.js";
import { inlineCode } from "./inline-code.js";
import { otherProgramFindings } from "./other-programs.js";
import { PathTree } from "./shell-invocations/path-tree.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import { heldProgramBlocks } from "./shell-policy/held-program-blocks.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import { shellScript } from "./shell-scripts.js";
import { shellVariables } from "./shell-variables.js";
import type { ShellCommand, ShellWord } from "./shell-word-parts.js";
import { placedScript } from "./source/embedded-script.js";
import { sourceOffset } from "./source/source-map.js";
import { applyTextEdits } from "./text-edits.js";
import { lineLocator } from "./text-lines.js";
import type { CallerFlags } from "./variable-flag-steps.js";
import { placedWord } from "./word-places.js";

/**
 * Dockerfiles and Containerfiles, read one instruction at a time with its lines joined
 * (dockerfile-instructions.ts). `RUN`, `CMD` and `ENTRYPOINT` take a command in shell form (a
 * line the shell splits) or in exec form: a JSON array of strings, each one word, which no shell
 * splits. Docker reads an instruction whose argument is not a valid JSON array as shell form, and
 * so does the migration.
 */

/**
 * An instruction that takes a command or a shell, before its `[`, after the flags of `RUN`
 * (`--mount=type=cache,target=/root/.npm`, `--network=none`). In capitals: an instruction's text
 * has its keyword in upper case whatever the file writes (dockerfile-instructions.ts), as the
 * launcher table reads the shell form (command-launchers.ts).
 */
const EXEC_FORM_START_RE = /^[ \t]*(?:RUN|CMD|ENTRYPOINT|SHELL)(?:[ \t]+--\S+)*[ \t]+\[/;
const SHELL_INSTRUCTION = "SHELL";
/** Blanks between the items of the array, on the one line of the joined instruction. */
const ARRAY_BLANK_RE = /[ \t]*/y;
/** A double-quoted string on one line; `JSON.parse` decides whether it is a JSON string. */
const QUOTED_RE = /"(?:[^"\\\n]|\\.)*"/y;
const ITEM_SEPARATOR = ",";
const ARRAY_END = "]";

/** Where a pattern with the sticky flag matches at `index`, or undefined. */
function matchAt(pattern: RegExp, text: string, index: number): string | undefined {
  pattern.lastIndex = index;
  return pattern.exec(text)?.[0];
}

/** The value of a JSON string, or undefined when `raw` is not one (a bad escape, a raw tab). */
function jsonString(raw: string): string | undefined {
  try {
    return JSON.parse(raw) as string;
  } catch (error) {
    // Docker reads an argument that is not valid JSON as shell form; so does the migration.
    if (error instanceof SyntaxError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * The words of the exec-form array whose `[` is at `start` of a text, by offsets in that text, or
 * undefined when it is not one.
 */
function execFormAt(text: string, start: number): ExecForm | undefined {
  const words: ShellWord[] = [];
  let index = start + 1;
  for (;;) {
    index += matchAt(ARRAY_BLANK_RE, text, index)?.length ?? 0;
    const raw = matchAt(QUOTED_RE, text, index);
    if (raw === undefined) {
      const isEmpty = text[index] === ARRAY_END && words.length === 0;
      return isEmpty ? { words } : undefined;
    }
    const value = jsonString(raw);
    if (value === undefined) {
      return undefined;
    }
    // A word is the text inside the quotes, as an exec-form item of a YAML file is.
    words.push({ start: index + 1, end: index + raw.length - 1, value, raw: raw.slice(1, -1) });
    index += raw.length;
    index += matchAt(ARRAY_BLANK_RE, text, index)?.length ?? 0;
    if (text[index] === ARRAY_END) {
      return { words };
    }
    if (text[index] !== ITEM_SEPARATOR) {
      return undefined;
    }
    index++;
  }
}

/** An instruction with its exec-form array, each word placed where the file writes it. */
export function withExecForm(instruction: DockerInstruction): FormInstruction {
  const { text } = instruction;
  const start = EXEC_FORM_START_RE.exec(text.text)?.[0].length;
  const form = start === undefined ? undefined : execFormAt(text.text, start - 1);
  const words = form?.words.map((word) => placedWord(word, text));
  return { ...instruction, form: words === undefined ? undefined : { words } };
}

/**
 * The commands that the exec-form arrays run: each array, except a `CMD` that an exec-form
 * entrypoint gets as arguments, which is read with it as the container runs them. `SHELL` sets a
 * shell, it runs nothing.
 */
function execRuns(instructions: readonly FormInstruction[], pairs: readonly ExecPair[]): ExecRun[] {
  const formed = instructions.filter(
    ({ keyword, form }) => form !== undefined && keyword !== SHELL_INSTRUCTION,
  );
  const byForm = new Map(formed.map((instruction) => [instruction.form, instruction]));
  const paired = new Set(pairs.map((pair) => pair.command));
  return [
    ...formed
      .filter(({ form }) => !paired.has(form as ExecForm))
      .map((instruction) => ({ words: (instruction.form as ExecForm).words, instruction })),
    ...pairs.flatMap((pair) =>
      containerCommand(pair.entrypoint.words, pair.command.words).map((words) => ({
        words,
        instruction: byForm.get(pair.entrypoint) as FormInstruction,
      })),
    ),
  ];
}

/** A command that an exec form runs, and the instruction that runs it. */
interface ExecRun {
  readonly words: ShellCommand;
  readonly instruction: FormInstruction;
}

/**
 * The items of the arrays that hold a whole command line of the generator, as the items of a
 * YAML exec form are read (command-line-items.ts): not the script of a shell's `-c`, nor the
 * code of an interpreter. An entrypoint that several commands are read with gives its item to
 * each, and the findings of one place are joined (textFindings).
 */
function commandLineWords(runs: readonly ShellCommand[], locate: Locate): ShellWord[] {
  const otherwise = new Set(
    runs.flatMap((words) => [shellScript(words), inlineCode(words)?.code].filter(isWord)),
  );
  return commandLineItemsOf(runs.flat(), (word) => otherwise.has(word), locate);
}

const isWord = (word: ShellWord | undefined): word is ShellWord => word !== undefined;

/**
 * The variables of `ARG` and `ENV` as values that `$NAME` runs: a value that runs the generator
 * is migrated where it is set, its flags where it is used.
 */
const variableValues = (variables: readonly DockerVariable[]): FileVariables =>
  shellVariables(
    variables.map(({ name, value }) => ({ name, value: value.text })),
    PARSED_COMMAND_READER,
  );

/**
 * The variables at each instruction: the `ARG` and `ENV` sets that reach it in its stage chain
 * (dockerfile-stage-variables.ts); `known`, all of the file's, for any other.
 */
function reachingVariables(
  stages: StageVariables,
  known: FileVariables,
): (instruction: FormInstruction) => FileVariables {
  return (instruction) => {
    const reaching = stages.at(instruction);
    return reaching === undefined ? known : shellVariables(reaching, PARSED_COMMAND_READER);
  };
}

/** The shell forms that another program runs (after a `SHELL` of one), as its code. */
const otherProgramSteps = (scripts: readonly ShellFormScript[], locate: Locate): Finding[] =>
  otherProgramFindings(
    scripts.flatMap(({ script, program }) =>
      program === undefined
        ? []
        : [{ code: script.text, place: sourceOffset(script.map, 0), program }],
    ),
    locate,
  );

/** The shell forms that a shell runs and the exec-form runs, with their instructions. */
function shellCommands(
  text: string,
  instructions: readonly FormInstruction[],
  runs: readonly ExecRun[],
) {
  const shellForms = shellFormScripts(text, instructions).filter(
    ({ program }) => program === undefined,
  );
  return [
    ...shellForms.map(({ script, instruction, isWindowsShell }) => ({
      script,
      instruction,
      shell: isWindowsShell ? { isWindowsShell } : {},
    })),
    ...runs.map(({ words, instruction }) => ({
      script: execFormScript(text, words),
      instruction,
      shell: {},
    })),
  ];
}

/**
 * The embedded scripts of a Dockerfile (ADR-048): the shell forms that a shell runs, the values
 * of `ARG` and `ENV` (Docker reads them, and `$NAME` may run them), and each exec-form run.
 */
function dockerfileReads(
  text: string,
  instructions: readonly FormInstruction[],
  runs: readonly ExecRun[],
  files: DockerFileSystems & { readonly stages: StageVariables },
): EmbeddedRead[] {
  const escapeMark = escapeCharacter(text);
  const variables = dockerVariables(instructions, escapeMark);
  const known = variableValues(variables);
  const variablesAt = reachingVariables(files.stages, known);
  const { placeOf } = files;
  // The shells of a stage are read in the order they run, so the facts of written files cross
  // from each to the later ones.
  const commands = shellCommands(text, instructions, runs).map(
    ({ script, instruction, shell }) => ({
      ...{ script, shell, place: placeOf(instruction) },
      variables: variablesAt(instruction),
    }),
  );
  const ordered = commands.sort((a, b) => (a.place?.order ?? 0) - (b.place?.order ?? 0));
  return [
    ...variables.map(({ name, value }) => ({
      script: placedScript(text, value, "whole"),
      holds: name,
      variables: known,
    })),
    ...ordered.map(({ script, shell, place, variables: reached }) => ({
      script,
      ...shell,
      ...runPlace(place),
      variables: reached,
    })),
  ];
}

/** The file system and working directory of a read, as far as they are known. */
function runPlace(
  place: InstructionRun | undefined,
): Pick<EmbeddedRead, "fileSystem" | "workingDirectory"> {
  if (place === undefined) {
    return {};
  }
  const { fileSystem, workingDirectory } = place;
  return workingDirectory === undefined ? { fileSystem } : { fileSystem, workingDirectory };
}

const runWords = (runs: readonly ExecRun[]) => runs.map(({ words }) => words);

/**
 * Migrate the commands of a Dockerfile: exec-form arrays word by word, everything else as shell
 * text, with the values of `ARG` and `ENV` variables as commands that `$NAME` runs, through the
 * parser and policy of ADR-048. Each finding names its `file:line`.
 */
export function migrateDockerfile(
  text: string,
  file: string,
  calledWith?: CallerFlags,
  held: readonly HeldValue[] = [],
): CommandMigration {
  const lineOf = lineLocator(text);
  const locate = (offset: number): string => `${file}:${lineOf(offset)}`;
  const instructions = dockerInstructions(text).map(withExecForm);
  const pairs = entrypointPairs(instructions);
  const runs = execRuns(instructions, pairs);
  const items = commandLineWords(runWords(runs), locate);
  const paths = new PathTree();
  const files = instructionRuns(instructions, paths);
  const escapeMark = escapeCharacter(text);
  const stages = new StageVariables(instructions, escapeMark);
  const reads = dockerfileReads(text, instructions, runs, { ...files, stages });
  const scripts = shellFormScripts(text, instructions);
  const embedded = embeddedFindings(text, reads, locate, { paths, copies: files.copies });
  const variables = dockerVariables(instructions, escapeMark);
  const found = heldProgramBlocks(embedded, text, locate, dockerProgramReading(scripts, variables));
  // A shell script entrypoint gets the items of a CMD as arguments, and may pass their flags on.
  const all = [
    ...withoutItemSteps(found, items),
    ...otherProgramSteps(scripts, locate),
    ...entrypointCommandFindings(pairs, locate),
    ...commandLineItemFindings(items, locate),
  ];
  const decided = keptRunFindings(all, { text, instructions }, calledWith);
  const { edits, changes, manualSteps } = textFindings(withHeldValues(decided, text, held), text);
  const reading = { instructions, stages, escapeMark, lineOf };
  const steps = [...manualSteps, ...buildArgumentSteps(changes, file, reading)];
  return { text: applyTextEdits(text, edits), changes, manualSteps: steps };
}
