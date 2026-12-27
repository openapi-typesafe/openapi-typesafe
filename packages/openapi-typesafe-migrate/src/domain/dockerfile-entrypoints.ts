import type { Finding, Locate } from "./argument-findings.js";
import type { DockerInstruction } from "./dockerfile-instructions.js";
import { entrypointArgumentFindings } from "./entrypoint-arguments.js";
import { shellScript } from "./shell-scripts.js";
import type { ShellWord } from "./shell-word-parts.js";

/**
 * Which `CMD` of a Dockerfile gives its items to which `ENTRYPOINT` (Docker's rules): within a
 * stage the last of each counts; a stage `FROM` an earlier one inherits its entrypoint, and its
 * command too unless it sets an entrypoint of its own. Only exec forms pair: a shell-form
 * entrypoint ignores the command, and a shell-form command would give `/bin/sh -c …` as arguments.
 *
 * An `ONBUILD CMD` or `ONBUILD ENTRYPOINT` runs first in an image built `FROM` this stage (a
 * later stage of the file, or another Dockerfile), as BuildKit builds it
 * (frontend/dockerfile/dockerfile2llb/convert.go): `initOnBuildTriggers` puts the triggers before
 * the child stage's own instructions, and they run as instructions of that stage. There
 * `dispatchEntrypoint` clears the command only when no `CMD` was set in the stage
 * (`!d.cmd.IsSet`), and a triggered `CMD` counts. So the child's command is its own `CMD`, else
 * the last triggered one, whatever its order against an `ENTRYPOINT`; only the command inherited
 * from the base image is dropped by an entrypoint the child stage sets, its own or triggered.
 * The child image may set its own after the triggers, which the file does not show; what the
 * triggers give is what it runs unless it does.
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

/** What a `FROM` names: its image (or the stage it starts from) and its own stage name. */
export function fromParts(text: string): { readonly image: string; readonly name?: string } {
  const [, image = "", name] = FROM_RE.exec(text) ?? [];
  return name === undefined ? { image } : { image, name: name.toLowerCase() };
}
const CMD = "CMD";
const ENTRYPOINT = "ENTRYPOINT";
/** How the report names an entrypoint whose script may pass its arguments on. */
const ENTRYPOINT_WRITTEN = "ENTRYPOINT";

/** An entrypoint or command instruction: its exec form, or undefined for the shell form. */
interface Instruction {
  readonly form: ExecForm | undefined;
}

/** A triggered `CMD` or `ENTRYPOINT`, which an image built from the stage runs first. */
interface Trigger extends Instruction {
  readonly isEntrypoint: boolean;
}

/** One build stage: the image or stage it starts from, its name, and what it sets. */
interface Stage {
  readonly base: string;
  readonly name: string | undefined;
  entrypoint: Instruction | undefined;
  command: Instruction | undefined;
  readonly triggers: Trigger[];
}

/** The stages of a Dockerfile with the last entrypoint and command each sets, and its triggers. */
function dockerStages(instructions: readonly FormInstruction[]): Stage[] {
  const stages: Stage[] = [];
  for (const { keyword, text, form, isTriggered } of instructions) {
    const stage = stages.at(-1);
    const isContainer = keyword === CMD || keyword === ENTRYPOINT;
    // Docker refuses `ONBUILD FROM`, so only an instruction of this image starts a stage.
    if (keyword === FROM && !isTriggered) {
      const { image: base, name } = fromParts(text.text);
      stages.push({ base, name, entrypoint: undefined, command: undefined, triggers: [] });
    } else if (stage !== undefined && isContainer && isTriggered) {
      stage.triggers.push({ form, isEntrypoint: keyword === ENTRYPOINT });
    } else if (stage !== undefined && isContainer) {
      stage[keyword === CMD ? "command" : "entrypoint"] = { form };
    }
  }
  return stages;
}

/**
 * The index of the stage that each stage's `FROM` names by name or by number among the stages
 * before it, or -1: one pass, with the names seen so far (the first stage of a name wins).
 */
function baseStages(stages: readonly Stage[]): number[] {
  const seen = new Map<string, number>();
  return stages.map((stage, index) => {
    const base = seen.get(stage.base.toLowerCase()) ?? -1;
    seen.set(`${index}`, index);
    if (stage.name !== undefined && !seen.has(stage.name)) {
      seen.set(stage.name, index);
    }
    return base;
  });
}

/** What an image built from a stage starts with once the stage's triggers ran. */
interface ChildStart {
  readonly entrypoint: Instruction | undefined;
  /** The last command a trigger set, which no entrypoint drops (see `stageStarts`). */
  readonly command: Instruction | undefined;
}

/** What a stage runs: its entrypoint and the command it gives it anew, and its child's start. */
interface StageStart {
  readonly entrypoint: Instruction | undefined;
  readonly command: Instruction | undefined;
  readonly child: ChildStart;
}

/**
 * What each stage runs, in order, as a base comes before the stages built from it. A stage runs
 * its own entrypoint, else the one an image built from its base starts with. It gives anew its
 * own command, or one that a trigger of its base set: the command inherited from the base itself
 * is paired in the base, with the same entrypoint or none (an entrypoint the stage sets drops
 * it). An image built from a stage starts with the last triggered entrypoint, else the stage's
 * own, and the last triggered command.
 */
function stageStarts(stages: readonly Stage[]): StageStart[] {
  const bases = baseStages(stages);
  const starts: StageStart[] = [];
  for (const [index, stage] of stages.entries()) {
    const base = starts[bases[index] ?? -1]?.child;
    const entrypoint = stage.entrypoint ?? base?.entrypoint;
    const triggered = stage.triggers.findLast(({ isEntrypoint }) => isEntrypoint);
    const child = {
      entrypoint: triggered ?? entrypoint,
      command: stage.triggers.findLast(({ isEntrypoint }) => !isEntrypoint),
    };
    starts.push({ entrypoint, command: stage.command ?? base?.command, child });
  }
  return starts;
}

/** An exec-form entrypoint of a stage and the exec-form command that it gets as arguments. */
export interface ExecPair {
  readonly entrypoint: ExecForm;
  readonly command: ExecForm;
}

/** The exec forms of a pair, or none when either is in shell form. */
const execPair = (pair: {
  readonly entrypoint: Instruction | undefined;
  readonly command: Instruction | undefined;
}): ExecPair[] => {
  const entrypoint = pair.entrypoint?.form;
  const command = pair.command?.form;
  return entrypoint === undefined || command === undefined ? [] : [{ entrypoint, command }];
};

/**
 * The exec-form command of each stage with the exec-form entrypoint it runs with, and the pair
 * that the stage's triggers give an image built from it.
 */
export function entrypointPairs(instructions: readonly FormInstruction[]): ExecPair[] {
  return stageStarts(dockerStages(instructions)).flatMap((start) => [
    ...execPair(start),
    ...execPair(start.child),
  ]);
}

/**
 * The entrypoint that the image of a Dockerfile runs: the last stage's, or the stage `target`
 * names (matched without regard to case). Undefined when the stages set none; a shell-form one
 * has no exec form.
 */
export function imageEntrypoint(
  instructions: readonly FormInstruction[],
  target?: string,
): { readonly form: ExecForm | undefined } | undefined {
  const stages = dockerStages(instructions);
  const starts = stageStarts(stages);
  const wanted = target?.toLowerCase();
  const index = wanted === undefined ? -1 : stages.findIndex(({ name }) => name === wanted);
  return (index < 0 ? starts.at(-1) : starts[index])?.entrypoint;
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
