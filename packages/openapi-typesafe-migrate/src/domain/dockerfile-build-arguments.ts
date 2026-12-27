import type { DockerInstruction } from "./dockerfile-instructions.js";
import { declaredArguments, type StageVariables } from "./dockerfile-stage-variables.js";
import type { Change, ManualStep } from "./migration-findings.js";

/**
 * The steps of the build arguments a Dockerfile's migration depends on (ADR-048, twentieth
 * review). An `ARG` default is the value of the default build, so the tool migrates it with the
 * text that reads it: `ARG GEN=openapi-typescript` and `RUN npx $GEN a.yaml -it` change
 * together, and the default build stays right. A build that sets the argument
 * (`--build-arg GEN=other`, Compose `build.args`) runs its own value with the migrated text, so
 * each changed instruction that reads a build argument, and each changed `ARG`, gets a step that
 * names them.
 */

/** What the steps are read from: the file's instructions and changes, and its stages. */
export interface BuildArgumentReading {
  readonly instructions: readonly DockerInstruction[];
  readonly stages: StageVariables;
  readonly escapeMark: string;
  /** The line of an offset of the file. */
  readonly lineOf: (offset: number) => number;
}

const LOCATION_SEPARATOR = ":";

/** The line a change names (`Dockerfile:3`), or undefined for another place. */
function changedLine(change: Change, file: string): number | undefined {
  const prefix = `${file}${LOCATION_SEPARATOR}`;
  const location = "location" in change ? change.location : "";
  return location.startsWith(prefix) ? Number(location.slice(prefix.length)) : undefined;
}

/** The first line of each instruction; an instruction ends where the next one starts. */
const firstLines = ({ instructions, lineOf }: BuildArgumentReading): number[] =>
  instructions.map(({ text }) => lineOf(text.offsets[0] ?? 0));

/** The index of the instruction that holds a line: the last one that starts at or before it. */
function instructionAt(starts: readonly number[], line: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((starts[middle] as number) <= line) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

/** The build arguments an instruction reads, or sets and declares for an `ARG`. */
const argumentsOf = (instruction: DockerInstruction, reading: BuildArgumentReading): string[] => [
  ...new Set([
    ...declaredArguments(instruction, reading.escapeMark),
    ...reading.stages.argumentsAt(instruction),
  ]),
];

/** The instructions that hold a change of the file, by index. */
function changedInstructions(changes: readonly Change[], file: string, starts: number[]) {
  const changed = new Set<number>();
  for (const change of changes) {
    const line = changedLine(change, file);
    if (line !== undefined && starts.length > 0) {
      changed.add(instructionAt(starts, line));
    }
  }
  return changed;
}

/**
 * The old flags the file's migration renamed: a value a build sets may hold any of them, since
 * an argument may reach any changed instruction of its stage.
 */
const renamedFlags = (changes: readonly Change[]): string[] => [
  ...new Set(changes.flatMap((change) => (change.kind === "flag-renamed" ? [change.from] : []))),
];

/** One step at each changed instruction that reads or sets build arguments (above). */
export function buildArgumentSteps(
  changes: readonly Change[],
  file: string,
  reading: BuildArgumentReading,
): ManualStep[] {
  const starts = firstLines(reading);
  const changed = changedInstructions(changes, file, starts);
  const flags = renamedFlags(changes);
  // Each argument is named once, at the first changed instruction that reads or sets it.
  const named = new Set<string>();
  return [...changed]
    .sort((left, right) => left - right)
    .flatMap((index) => {
      const instruction = reading.instructions[index] as DockerInstruction;
      const names = argumentsOf(instruction, reading).filter((name) => !named.has(name));
      for (const name of names) {
        named.add(name);
      }
      const location = `${file}${LOCATION_SEPARATOR}${starts[index]}`;
      const step = { kind: "build-argument" as const, location, names, flags };
      return names.length === 0 ? [] : [step];
    });
}
