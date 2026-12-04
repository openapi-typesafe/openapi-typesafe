import { copyFromStage, runMounts, type WrittenCopy } from "./dockerfile-copies.js";
import type { DockerInstruction } from "./dockerfile-instructions.js";
import type { PathNode, PathTree } from "./shell-invocations/path-tree.js";
import type { FileCopy } from "./shell-invocations/shared-file-runs.js";
import type { FileSystemCopy } from "./shell-policy/embedded-findings.js";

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
const WORKDIR = "WORKDIR";
const CONTAINER_START: ReadonlySet<string> = new Set(["CMD", "ENTRYPOINT"]);
/** `FROM [--platform=…] image [AS name]`, the image in group 1 and the name in group 2. */
const FROM_RE = /^[ \t]*FROM[ \t]+(?:--\S+[ \t]+)*(\S+)(?:[ \t]+AS[ \t]+(\S+))?/i;
/** What makes a written path not known for certain: a glob, a variable, a quote or escape. */
const UNCERTAIN_RE = /[*?[$"'\\]/;
const SEPARATOR = "/";
/** The marker in a `COPY --parents` source after which its folders are kept: `/w/./a/gen.sh`. */
const PARENTS_PIVOT = "/./";
const LEADING_SLASHES_RE = /^\/+/;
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

/** A copy between stages of the file, by the numbers of the stages, resolved where it can be. */
interface StageCopy {
  readonly from: number;
  readonly to: number;
  readonly copy: FileCopy;
}

/** A written path as a node, undefined when it is not known for certain. */
function certainPath(path: string, directory: PathNode | undefined, paths: PathTree) {
  return UNCERTAIN_RE.test(path) ? undefined : paths.resolve(path, directory);
}

/**
 * The folders of a source that `COPY --parents` keeps under the destination: those after a
 * `/./` in it, else all of them from the root (`/w/gen.sh` gives `w/gen.sh`).
 */
function keptPath(source: string): string {
  const pivot = source.indexOf(PARENTS_PIVOT);
  return pivot === -1
    ? source.replace(LEADING_SLASHES_RE, "")
    : source.slice(pivot + PARENTS_PIVOT.length);
}

/**
 * One source of a copy: its path in the other stage, from the root, and where it goes. With
 * `--parents` the source's own path goes under the destination; else the source goes to the
 * destination, or into it as a folder for several sources or a destination ending in `/`.
 */
function fileCopy(
  source: string,
  copy: WrittenCopy,
  destination: PathNode | undefined,
  paths: PathTree,
): FileCopy {
  const sourceNode = certainPath(source, paths.root, paths);
  if (copy.keepsParents === true) {
    const kept = keptPath(source);
    const target = destination === undefined ? undefined : certainPath(kept, destination, paths);
    return { source: sourceNode, destination: target, isIntoFolder: false };
  }
  const isIntoFolder = copy.sources.length > 1 || copy.destination.endsWith(SEPARATOR);
  return { source: sourceNode, destination, isIntoFolder };
}

/**
 * The copies of files of other stages that an instruction of the stage of `state` makes. The
 * sources of a copy are paths of the other stage from its root; the destination resolves
 * against the working directory of the copying stage.
 */
function stageCopies(
  instruction: DockerInstruction,
  stages: StageSets,
  state: StageState,
  paths: PathTree,
): StageCopy[] {
  const { keyword, text } = instruction;
  const written = [copyFromStage(keyword, text.text), ...runMounts(keyword, text.text)];
  return written.flatMap((copy: WrittenCopy | undefined) => {
    const from = copy === undefined ? undefined : stages.named(copy.from);
    if (copy === undefined || from === undefined) {
      return [];
    }
    const destination = certainPath(copy.destination, state.directory, paths);
    const files = copy.sources.map((source) => fileCopy(source, copy, destination, paths));
    if (files.every(isSamePath)) {
      stages.join(state.stage, from);
      return [];
    }
    return files.map((file) => ({ from, to: state.stage, copy: file }));
  });
}

/**
 * Whether a copy puts its source at the same path (`COPY --from=a / /`, `/w /w`). Such copies
 * join the two stages into one file system, as a `FROM` does: a chain of them then costs one
 * look up, where following each copy would cost the length of the chain for every file.
 */
function isSamePath({ source, destination, isIntoFolder }: FileCopy): boolean {
  if (source === undefined || destination === undefined) {
    return false;
  }
  // A folder goes into a destination as its files (`COPY / /`); a file goes into a folder.
  return source === destination || (isIntoFolder && source.parent === destination);
}

/**
 * Where an instruction placed in a stage runs: `CMD` and `ENTRYPOINT` after every instruction,
 * when the container starts.
 */
function placeRun(
  place: StageState & { readonly index: number },
  fileSystem: string,
  instruction: DockerInstruction,
  count: number,
): InstructionRun {
  const isAtStart = CONTAINER_START.has(instruction.keyword);
  const order = isAtStart ? count : place.index;
  return { fileSystem, workingDirectory: place.directory, order };
}

/** Where and when each instruction runs, and the copies between the file systems of stages. */
export interface DockerFileSystems {
  readonly placeOf: (instruction: DockerInstruction) => InstructionRun | undefined;
  readonly copies: readonly FileSystemCopy[];
}

/** Where and when each instruction runs, for those that a stage runs. */
export function instructionRuns(
  instructions: readonly DockerInstruction[],
  paths: PathTree,
): DockerFileSystems {
  const stages = new StageSets();
  const ends = new Map<number, PathNode | undefined>();
  const placed = new Map<DockerInstruction, StageState & { readonly index: number }>();
  const copies: StageCopy[] = [];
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
    copies.push(...stageCopies(instruction, stages, state, paths));
    state.directory =
      keyword === WORKDIR ? nextDirectory(text.text, state.directory, paths) : state.directory;
    placed.set(instruction, { ...state, index });
  }
  const fileSystemOf = (stage: number): string => String(stages.root(stage));
  const placeOf = (instruction: DockerInstruction): InstructionRun | undefined => {
    const place = placed.get(instruction);
    return place && placeRun(place, fileSystemOf(place.stage), instruction, instructions.length);
  };
  const named = copies.map(({ from, to, copy }) => ({
    ...copy,
    from: fileSystemOf(from),
    to: fileSystemOf(to),
  }));
  return { placeOf, copies: named };
}
