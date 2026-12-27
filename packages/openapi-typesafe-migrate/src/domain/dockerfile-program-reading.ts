import type { ShellFormScript } from "./dockerfile-scripts.js";
import type { DockerVariable } from "./dockerfile-variables.js";
import type { ProgramReading } from "./shell-policy/held-program-blocks.js";
import { sourceOffset } from "./source/source-map.js";

/**
 * How a Dockerfile is read for held-program-blocks.ts: its shell forms as texts placed in the
 * file, and the `ARG` or `ENV` variable whose value holds an offset, since a rename in such a
 * value names no variable itself.
 */
export function dockerProgramReading(
  scripts: readonly ShellFormScript[],
  variables: readonly DockerVariable[],
): ProgramReading {
  const shells = scripts.map(({ script }) => ({
    text: script.text,
    fileOffset: (offset: number) => sourceOffset(script.map, offset),
  }));
  const holderAt = (offset: number): string | undefined =>
    variables.find(({ value }) => {
      const first = value.offsets[0];
      const last = value.ends.at(-1);
      return first !== undefined && last !== undefined && offset >= first && offset < last;
    })?.name;
  return { shells, holderAt };
}
