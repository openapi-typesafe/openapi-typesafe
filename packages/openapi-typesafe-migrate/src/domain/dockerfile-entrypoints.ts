import type { Finding, Locate } from "./argument-findings.js";
import type { DockerInstruction } from "./dockerfile-instructions.js";
import { entrypointArgumentFindings } from "./entrypoint-arguments.js";
import { shellScript } from "./shell-scripts.js";
import type { ShellWord } from "./shell-words.js";

/**
 * Which `CMD` of a Dockerfile gives its items to which `ENTRYPOINT` (Docker's rules): within a
 * stage the last of each counts; a stage `FROM` an earlier one inherits its entrypoint, and its
 * command too unless it sets an entrypoint of its own. Only exec forms pair: a shell-form
 * entrypoint ignores the command, and a shell-form command would give `/bin/sh -c …` as arguments.
 * An `ONBUILD CMD` or `ONBUILD ENTRYPOINT` sets the container of an image built `FROM` this
 * one, which the file does not show, so it is read alone, as written.
 */

/** The words of one exec-form array, each placed where it is written. */
export interface ExecForm {
  readonly words: readonly ShellWord[];
}

/** An instruction of a Dockerfile, and its exec-form array when it has one. */
export interface FormInstruction extends DockerInstruction {
  readonly form: ExecForm | undefined;
}

/** `FROM [--platform=…] image [AS name]`; a stage name is matched without regard to case. */
const FROM_RE = /^[ \t]*FROM[ \t]+(?:--\S+[ \t]+)*(\S+)(?:[ \t]+AS[ \t]+(\S+))?/i;
const FROM = "FROM";
const CMD = "CMD";
const ENTRYPOINT = "ENTRYPOINT";
/** How the report names an entrypoint whose script may pass its arguments on. */
const ENTRYPOINT_WRITTEN = "ENTRYPOINT";

/** An entrypoint or command instruction: its exec form, or undefined for the shell form. */
interface Instruction {
  readonly form: ExecForm | undefined;
}

/** One build stage: the image or stage it starts from, its name, and what it sets. */
interface Stage {
  readonly base: string;
  readonly name: string | undefined;
  entrypoint: Instruction | undefined;
  command: Instruction | undefined;
}

/** The stages of a Dockerfile with the last entrypoint and command each sets. */
function dockerStages(instructions: readonly FormInstruction[]): Stage[] {
  const stages: Stage[] = [];
  for (const { keyword, text, form, isTriggered } of instructions) {
    // Docker refuses `ONBUILD FROM`, so only an instruction of this image starts a stage.
    const stage = isTriggered ? undefined : stages.at(-1);
    if (keyword === FROM && !isTriggered) {
      const from = FROM_RE.exec(text.text);
      const name = from?.[2]?.toLowerCase();
      stages.push({ base: from?.[1] ?? "", name, entrypoint: undefined, command: undefined });
    } else if (stage !== undefined && (keyword === CMD || keyword === ENTRYPOINT)) {
      stage[keyword === CMD ? "command" : "entrypoint"] = { form };
    }
  }
  return stages;
}

/** The stage that `FROM` names by name or by number, among the stages before `index`. */
function baseStage(stages: readonly Stage[], index: number): number {
  const base = stages[index]?.base.toLowerCase();
  return stages.findIndex((stage, at) => at < index && (stage.name === base || `${at}` === base));
}

/** The entrypoint a stage runs: its own, or the one of the stage it starts from. */
function entrypointOf(stages: readonly Stage[], index: number): Instruction | undefined {
  const own = stages[index]?.entrypoint;
  const base = baseStage(stages, index);
  return own ?? (base === -1 ? undefined : entrypointOf(stages, base));
}

/** An exec-form entrypoint of a stage and the exec-form command that it gets as arguments. */
export interface ExecPair {
  readonly entrypoint: ExecForm;
  readonly command: ExecForm;
}

/** The exec-form command of each stage with the exec-form entrypoint it runs with. */
export function entrypointPairs(instructions: readonly FormInstruction[]): ExecPair[] {
  const stages = dockerStages(instructions);
  return stages.flatMap((stage, index) => {
    const entrypoint = entrypointOf(stages, index)?.form;
    const command = stage.command?.form;
    return entrypoint === undefined || command === undefined ? [] : [{ entrypoint, command }];
  });
}

/**
 * The old flags in the exec-form `CMD` of each stage whose entrypoint is a shell script that may
 * pass them on (`ENTRYPOINT ["sh", "-c", "npx openapi-typescript \"$@\"", "--"]`). The command
 * that the items of both make is read as one (entrypoint-arguments.ts), so the flags after an
 * entrypoint that runs the generator are found there.
 */
export function entrypointCommandFindings(pairs: readonly ExecPair[], locate: Locate): Finding[] {
  return pairs.flatMap(({ entrypoint, command }) => {
    if (shellScript(entrypoint.words) === undefined) {
      return [];
    }
    const pair = { entrypoint: entrypoint.words, command: command.words };
    return entrypointArgumentFindings({ ...pair, written: ENTRYPOINT_WRITTEN }, locate);
  });
}
