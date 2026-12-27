import type { ChainPrograms } from "./make-chain-programs.js";
import type { MakeChain } from "./make-chains.js";

/**
 * A walk through the references that are the program word of a Makefile command (`P1 :=
 * $(P0)`), each replaced by the first command of each value of the variable. Each command is a
 * frame on one stack, not a call, so a chain of any length or shape needs no call stack and no
 * depth bound. A reference with one value goes on in its frame; one with several waits on a
 * frame per value and joins what they give. A value read whole (the command is the reference
 * alone) gives what its frame ends with, which is kept (ChainPrograms) unless a cycle cut the
 * walk inside it.
 */

/** What one command of a walk gives: its result, the next command, or the reference it names. */
export type WalkStep<Command, Result> =
  | { readonly kind: "done"; readonly result: Result }
  | { readonly kind: "next"; readonly command: Command }
  | ReferenceStep<Command, Result>;

/** A command whose program word is a reference to `target`. */
export interface ReferenceStep<Command, Result> {
  readonly kind: "reference";
  readonly target: string;
  /** What the command gives when the walk is already in the variable (a cycle). */
  readonly onCycle: Result;
  /** What each value of the variable gives in the reference's place; read once entered. */
  readonly branches: () => readonly WalkBranch<Command, Result>[];
}

/** What one value gives a reference, and the value when the command is the reference alone. */
export interface WalkBranch<Command, Result> {
  readonly step: WalkStep<Command, Result>;
  readonly whole: MakeChain | undefined;
}

/** How one kind of walk reads a command, joins the values of a reference, and keeps results. */
export interface WalkRules<Command, Result> {
  readonly step: (command: Command) => WalkStep<Command, Result>;
  readonly join: (results: readonly Result[]) => Result;
  readonly remember: (chain: MakeChain, result: Result) => void;
}

/** The variables a walk is in, and the file's memo of values, which counts the cuts. */
export interface WalkPlace {
  readonly visiting: Set<string>;
  readonly programs: ChainPrograms;
}

interface WalkFrame<Command, Result> {
  state: WalkStep<Command, Result>;
  branches: readonly WalkBranch<Command, Result>[] | undefined;
  readonly results: Result[];
  readonly entered: string[];
  readonly whole: MakeChain[];
  readonly cutsBefore: number;
}

/** What a command gives at the end of its walk. */
export function walkReferences<Command, Result>(
  command: Command,
  rules: WalkRules<Command, Result>,
  place: WalkPlace,
): Result {
  const start = { step: { kind: "next", command } as const, whole: undefined };
  const stack = [frameOf<Command, Result>(start, place)];
  let done: Result | undefined;
  for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
    const child = advanced(frame, rules, place);
    if (child === undefined) {
      stack.pop();
      done = finished(frame, rules, place);
      stack.at(-1)?.results.push(done);
    } else {
      stack.push(child);
    }
  }
  return done as Result;
}

const frameOf = <Command, Result>(
  { step, whole }: WalkBranch<Command, Result>,
  place: WalkPlace,
): WalkFrame<Command, Result> => ({
  state: step,
  branches: undefined,
  results: [],
  entered: [],
  whole: whole === undefined ? [] : [whole],
  cutsBefore: place.programs.cutCount(),
});

/** Reads a frame on: the frame of the value it waits on next, or undefined once it is done. */
function advanced<Command, Result>(
  frame: WalkFrame<Command, Result>,
  rules: WalkRules<Command, Result>,
  place: WalkPlace,
): WalkFrame<Command, Result> | undefined {
  while (frame.branches === undefined && frame.state.kind !== "done") {
    const { state } = frame;
    frame.state = state.kind === "next" ? rules.step(state.command) : entered(frame, state, place);
  }
  const branch = frame.branches?.[frame.results.length];
  if (frame.branches !== undefined && branch === undefined) {
    frame.state = { kind: "done", result: rules.join(frame.results) };
    frame.branches = undefined;
  }
  return branch === undefined ? undefined : frameOf(branch, place);
}

/** Enters the variable a command names: the step its one value gives, or waits on several. */
function entered<Command, Result>(
  frame: WalkFrame<Command, Result>,
  step: ReferenceStep<Command, Result>,
  { visiting, programs }: WalkPlace,
): WalkStep<Command, Result> {
  if (visiting.has(step.target)) {
    programs.cut();
    return { kind: "done", result: step.onCycle };
  }
  visiting.add(step.target);
  frame.entered.push(step.target);
  const branches = step.branches();
  const [only] = branches;
  if (branches.length !== 1 || only === undefined) {
    frame.branches = branches;
    return step;
  }
  if (only.whole !== undefined) {
    frame.whole.push(only.whole);
  }
  return only.step;
}

/** What a done frame gives; the values it went through whole keep it unless a cut shaped it. */
function finished<Command, Result>(
  frame: WalkFrame<Command, Result>,
  rules: WalkRules<Command, Result>,
  { visiting, programs }: WalkPlace,
): Result {
  for (const name of frame.entered) {
    visiting.delete(name);
  }
  const result = (frame.state as { readonly result: Result }).result;
  if (programs.cutCount() === frame.cutsBefore) {
    for (const chain of frame.whole) {
      rules.remember(chain, result);
    }
  }
  return result;
}
