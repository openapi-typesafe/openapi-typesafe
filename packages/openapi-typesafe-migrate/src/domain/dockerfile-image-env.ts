import { fromParts } from "./dockerfile-entrypoints.js";
import {
  type DockerInstruction,
  dockerInstructions,
  escapeCharacter,
} from "./dockerfile-instructions.js";
import { dockerVariables } from "./dockerfile-variables.js";
import type { LeftName } from "./shell-policy/prior-names.js";

/**
 * The names a Dockerfile's `ENV` sets in the containers of the image a stage builds: the stage's
 * own and those of the stages it starts from. A value Docker expands (`ENV A=$B`) is the run's;
 * a name the base image sets is not read, as the image is not, so it stays open.
 */

const FROM = "FROM";
const ENV = "ENV";
const DOCKER_EXPANSION = "$";

/** One stage: the stage it starts from, by index, or -1 for an image; its `ENV` names. */
interface EnvStage {
  readonly base: number;
  readonly name: string | undefined;
  readonly names: Map<string, LeftName>;
}

/** The names that one `ENV` instruction sets, a value that Docker expands left to the run. */
function envNames(instruction: DockerInstruction, escapeMark: string): LeftName[] {
  if (instruction.isTriggered) {
    // A trigger runs in the stages built from this one, with values the tool does not place.
    return dockerVariables([instruction], escapeMark).map(({ name }) => openName(name));
  }
  return dockerVariables([instruction], escapeMark).map(({ name, value }) =>
    value.text.includes(DOCKER_EXPANSION)
      ? openName(name)
      : { name, values: [value.text], isWhole: true },
  );
}

const openName = (name: string): LeftName => ({ name, values: undefined, isWhole: true });

/** The stages of a Dockerfile, each with the `ENV` names it sets itself. */
function envStages(text: string): EnvStage[] {
  const escapeMark = escapeCharacter(text);
  const stages: EnvStage[] = [];
  const named = new Map<string, number>();
  for (const instruction of dockerInstructions(text)) {
    if (instruction.keyword === FROM && !instruction.isTriggered) {
      const { image, name } = fromParts(instruction.text.text);
      const base = named.get(image.toLowerCase()) ?? -1;
      named.set(`${stages.length}`, stages.length);
      if (name !== undefined && !named.has(name)) {
        named.set(name, stages.length);
      }
      stages.push({ base, name, names: new Map() });
    } else if (instruction.keyword === ENV) {
      for (const left of envNames(instruction, escapeMark)) {
        stages.at(-1)?.names.set(left.name, left);
      }
    }
  }
  return stages;
}

/**
 * The `ENV` names of the image that the stage `target` builds, or the last stage: those of the
 * stages it starts from first, then its own.
 */
export function imageEnvironment(text: string, target?: string): Map<string, LeftName> {
  const stages = envStages(text);
  const wanted = target?.toLowerCase();
  let at =
    wanted === undefined ? stages.length - 1 : stages.findIndex((stage) => stage.name === wanted);
  const chain: EnvStage[] = [];
  for (let stage = stages[at]; stage !== undefined; stage = stages[at]) {
    chain.push(stage);
    at = stage.base;
  }
  return new Map(chain.reverse().flatMap((stage) => [...stage.names]));
}
