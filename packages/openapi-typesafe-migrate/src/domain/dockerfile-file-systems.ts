import type { DockerInstruction } from "./dockerfile-instructions.js";
import type { PathNode, PathTree } from "./shell-invocations/path-tree.js";

/**
 * Where and when each instruction of a Dockerfile runs, for the files that one shell writes and
 * a later one runs (shared-file-runs.ts). A stage has one file system; `FROM a` starts from the
 * file system of stage `a`, and `COPY --from=a` brings files of `a` in, so those stages share
 * one. `WORKDIR` sets the directory that relative paths resolve against: an absolute one sets
 * it, a relative one joins it, and one with a variable makes it unknown, as does the start of a
 * stage from an image. `CMD` and `ENTRYPOINT` run when the container starts, after every
 * instruction of the stage. An `ONBUILD` instruction runs in another image and shares nothing.
 */

/** Where an instruction runs: its file system, its working directory, its place in time. */
export interface InstructionRun {
  readonly fileSystem: string;
  readonly workingDirectory: PathNode | undefined;
  /** The order in which the shells of the file system run: later is greater. */
  readonly order: number;
}

const FROM = "FROM";
const COPY = "COPY";
const WORKDIR = "WORKDIR";
const CONTAINER_START: ReadonlySet<string> = new Set(["CMD", "ENTRYPOINT"]);
/** `FROM [--platform=…] image [AS name]`, the image in group 1 and the name in group 2. */
const FROM_RE = /^[ \t]*FROM[ \t]+(?:--\S+[ \t]+)*(\S+)(?:[ \t]+AS[ \t]+(\S+))?/i;
const COPY_FROM_RE = /[ \t]--from=(\S+)/i;
/** `WORKDIR path`: the path in group 1, with the blanks around it. */
const WORKDIR_RE = /^[ \t]*WORKDIR[ \t](.*)$/is;
const QUOTES_RE = /^(["'])(.*)\1$/s;
const VARIABLE = "$";

/**
 * The stages of a file, joined where one starts from or copies from another. Docker numbers the
 * stages that a `FROM` starts from 0 (`COPY --from=0`); the instructions before the first `FROM`
 * (`ARG`) are a stage of their own here, with no number.
 */
class StageSets {
  readonly #parents: number[] = [];
  readonly #names = new Map<string, number>();
  #numbered = 0;

  /** The instructions before the first `FROM`. */
  addPreamble(): number {
    const stage = this.#parents.length;
    this.#parents.push(stage);
    return stage;
  }

  /** A stage that a `FROM` starts, named by its number and by its `AS` name. */
  add(name: string | undefined): number {
    const stage = this.addPreamble();
    this.#names.set(String(this.#numbered), stage);
    this.#numbered += 1;
    if (name !== undefined) {
      this.#names.set(name.toLowerCase(), stage);
    }
    return stage;
  }

  /** The stage that a `FROM` image or a `--from` value names, if it names one. */
  named(reference: string): number | undefined {
    return this.#names.get(reference.toLowerCase());
  }

  join(stage: number, other: number): void {
    this.#parents[this.root(stage)] = this.root(other);
  }

  root(stage: number): number {
    let at = stage;
    while (this.#parents[at] !== at) {
      at = this.#parents[at] as number;
    }
    return at;
  }
}

/** The directory that a `WORKDIR` sets after `current`, undefined when it is not known. */
function nextDirectory(
  text: string,
  current: PathNode | undefined,
  paths: PathTree,
): PathNode | undefined {
  // The blanks are trimmed in code: a lazy group before trailing blanks backtracks squarely.
  const written = (WORKDIR_RE.exec(text)?.[1] ?? "").trim();
  const value = QUOTES_RE.exec(written)?.[2] ?? written;
  return value === "" || value.includes(VARIABLE) ? undefined : paths.resolve(value, current);
}

/** What a stage's instructions share as they are read in order. */
interface StageState {
  stage: number;
  directory: PathNode | undefined;
}

/** Starts a stage: from a stage of the file it shares its files and its directory. */
function startStage(text: string, stages: StageSets, ends: Map<number, PathNode | undefined>) {
  const [, image = "", name] = FROM_RE.exec(text) ?? [];
  const from = stages.named(image);
  const stage = stages.add(name);
  if (from !== undefined) {
    stages.join(stage, from);
  }
  return { stage, directory: from === undefined ? undefined : ends.get(from) };
}

/** Where and when each instruction runs, for those that a stage runs. */
export function instructionRuns(
  instructions: readonly DockerInstruction[],
  paths: PathTree,
): (instruction: DockerInstruction) => InstructionRun | undefined {
  const stages = new StageSets();
  const ends = new Map<number, PathNode | undefined>();
  const placed = new Map<DockerInstruction, StageState & { readonly index: number }>();
  let state: StageState = { stage: stages.addPreamble(), directory: undefined };
  for (const [index, instruction] of instructions.entries()) {
    const { keyword, text, isTriggered } = instruction;
    if (isTriggered) {
      continue;
    }
    if (keyword === FROM) {
      ends.set(state.stage, state.directory);
      state = startStage(text.text, stages, ends);
      continue;
    }
    const copied = keyword === COPY ? COPY_FROM_RE.exec(text.text)?.[1] : undefined;
    const source = copied === undefined ? undefined : stages.named(copied);
    if (source !== undefined) {
      stages.join(state.stage, source);
    }
    state.directory =
      keyword === WORKDIR ? nextDirectory(text.text, state.directory, paths) : state.directory;
    placed.set(instruction, { ...state, index });
  }
  return (instruction) => {
    const place = placed.get(instruction);
    const isAtStart = CONTAINER_START.has(instruction.keyword);
    return place === undefined
      ? undefined
      : {
          fileSystem: String(stages.root(place.stage)),
          workingDirectory: place.directory,
          order: isAtStart ? instructions.length : place.index,
        };
  };
}
