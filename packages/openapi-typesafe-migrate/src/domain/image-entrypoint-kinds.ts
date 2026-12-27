import { imageEntrypoint } from "./dockerfile-entrypoints.js";
import { dockerInstructions } from "./dockerfile-instructions.js";
import { withExecForm } from "./dockerfile-migration.js";
import { mayNameGenerator } from "./package-names.js";

/**
 * What the image of a Dockerfile does with the words a run gives it (round 20): Docker appends
 * them to an exec-form `ENTRYPOINT`, so they reach the generator when that entrypoint names it
 * (`ENTRYPOINT ["npx", "openapi-typescript"]`, or a shell script that runs it), and another
 * program otherwise. A shell-form entrypoint runs `/bin/sh -c` and drops them, and with no
 * entrypoint the words are the command itself, which its own reader migrates. A base image from
 * outside the project sets an entrypoint the tool does not read; a project builds its generator
 * images in its own Dockerfiles, so such a base counts as none.
 */
export type ImageArgumentsReach = "generator" | "elsewhere";

/** Where the words of a run of the image that a Dockerfile builds go (above). */
export function imageArgumentsReach(text: string, target?: string): ImageArgumentsReach {
  const entrypoint = imageEntrypoint(dockerInstructions(text).map(withExecForm), target);
  const words = entrypoint?.form?.words ?? [];
  return words.some(({ value }) => mayNameGenerator(value)) ? "generator" : "elsewhere";
}
