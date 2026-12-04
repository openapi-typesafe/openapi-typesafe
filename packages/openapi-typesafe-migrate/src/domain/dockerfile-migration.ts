import type { Finding, Locate } from "./argument-findings.js";
import {
  commandLineItemFindings,
  commandLineItemsOf,
  withoutItemSteps,
} from "./command-line-items.js";
import { type CommandMigration, textFindings } from "./command-migration.js";
import {
  type ExecForm,
  type ExecPair,
  entrypointCommandFindings,
  entrypointPairs,
  type FormInstruction,
} from "./dockerfile-entrypoints.js";
import {
  type DockerInstruction,
  dockerInstructions,
  escapeCharacter,
} from "./dockerfile-instructions.js";
import { type ShellFormScript, shellFormScripts } from "./dockerfile-scripts.js";
import { type DockerVariable, dockerVariables } from "./dockerfile-variables.js";
import { containerCommand } from "./entrypoint-arguments.js";
import { execFormScript } from "./exec-form-scripts.js";
import type { FileVariables } from "./file-variables.js";
import { inlineCode } from "./inline-code.js";
import { namesOriginalPackage } from "./package-names.js";
import { type EmbeddedRead, embeddedFindings } from "./shell-policy/embedded-findings.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import { shellScript } from "./shell-scripts.js";
import { shellVariables } from "./shell-variables.js";
import type { ShellCommand, ShellWord } from "./shell-words.js";
import { placedScript } from "./source/embedded-script.js";
import { sourceOffset } from "./source/source-map.js";
import { applyTextEdits } from "./text-edits.js";
import { lineLocator } from "./text-lines.js";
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
function withExecForm(instruction: DockerInstruction): FormInstruction {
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
function execRuns(instructions: readonly FormInstruction[], pairs: readonly ExecPair[]) {
  const forms = instructions.flatMap(({ keyword, form }) =>
    form === undefined || keyword === SHELL_INSTRUCTION ? [] : [form],
  );
  const paired = new Set(pairs.map((pair) => pair.command));
  return [
    ...forms.filter((form) => !paired.has(form)).map((form) => form.words),
    ...pairs.flatMap((pair) => containerCommand(pair.entrypoint.words, pair.command.words)),
  ];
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

/** A shell form that another program runs and that names an old package: code the tool skips. */
const otherProgramSteps = (scripts: readonly ShellFormScript[], locate: Locate): Finding[] =>
  scripts.flatMap(({ script, program }) => {
    const start = sourceOffset(script.map, 0);
    return program === undefined || !namesOriginalPackage(script.text)
      ? []
      : [
          {
            offset: start,
            manualStep: { kind: "script-not-shell", location: locate(start), shell: program },
          },
        ];
  });

/**
 * The embedded scripts of a Dockerfile (ADR-048): the shell forms that a shell runs, the values
 * of `ARG` and `ENV` (Docker reads them, and `$NAME` may run them), and each exec-form run.
 */
function dockerfileReads(
  text: string,
  instructions: readonly FormInstruction[],
  runs: readonly ShellCommand[],
): EmbeddedRead[] {
  const variables = dockerVariables(instructions, escapeCharacter(text));
  const known = variableValues(variables);
  const shellForms = shellFormScripts(text, instructions).filter(
    ({ program }) => program === undefined,
  );
  const stages = stageFileSystems(instructions);
  return [
    ...shellForms.map(({ script, instruction }) => ({ script, ...stages(instruction) })),
    ...variables.map(({ value }) => ({ script: placedScript(text, value, "whole") })),
    ...runs.map((words) => ({ script: execFormScript(text, words) })),
  ].map((read) => ({ ...read, variables: known }));
}

const FROM_INSTRUCTION = "FROM";

/**
 * The file system of each instruction: the shell forms of one stage run in its one file system,
 * in order, so a file that a RUN writes is there for the later ones. An `ONBUILD` instruction
 * runs in another image, so it shares none.
 */
function stageFileSystems(instructions: readonly FormInstruction[]) {
  const stages = new Map<FormInstruction, string>();
  let stage = 0;
  for (const instruction of instructions) {
    if (instruction.keyword === FROM_INSTRUCTION && !instruction.isTriggered) {
      stage++;
    } else if (!instruction.isTriggered) {
      stages.set(instruction, String(stage));
    }
  }
  return (instruction: FormInstruction): { fileSystem?: string } => {
    const fileSystem = stages.get(instruction);
    return fileSystem === undefined ? {} : { fileSystem };
  };
}

/**
 * Migrate the commands of a Dockerfile: exec-form arrays word by word, everything else as shell
 * text, with the values of `ARG` and `ENV` variables as commands that `$NAME` runs, through the
 * parser and policy of ADR-048. Each finding names its `file:line`.
 */
export function migrateDockerfile(text: string, file: string): CommandMigration {
  const lineOf = lineLocator(text);
  const locate = (offset: number): string => `${file}:${lineOf(offset)}`;
  const instructions = dockerInstructions(text).map(withExecForm);
  const pairs = entrypointPairs(instructions);
  const runs = execRuns(instructions, pairs);
  const items = commandLineWords(runs, locate);
  const found = embeddedFindings(text, dockerfileReads(text, instructions, runs), locate);
  // A shell script entrypoint gets the items of a CMD as arguments, and may pass their flags on.
  const { edits, changes, manualSteps } = textFindings([
    ...withoutItemSteps(found, items),
    ...otherProgramSteps(shellFormScripts(text, instructions), locate),
    ...entrypointCommandFindings(pairs, locate),
    ...commandLineItemFindings(items, locate),
  ]);
  return { text: applyTextEdits(text, edits), changes, manualSteps };
}
