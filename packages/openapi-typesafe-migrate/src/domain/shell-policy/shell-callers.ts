import type { Locate } from "../argument-findings.js";
import { type OpenEdge, openSet } from "../closed-set.js";

import { baseNameOf } from "../launched-words.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import { callerArgumentsSteps } from "./caller-arguments.js";
import { type CallerOutcome, type CallerScript, graphCallerSteps } from "./graph-caller-steps.js";

/**
 * The callers of a generator command: the call graph's (graph-caller-steps.ts), which reads
 * calls, forwards, `sh -c 'script' name words…` and the uses of an alias; and the input of
 * `xargs`, which is no call the tool can read.
 */

/** xargs's input, which the tool does not read. */
const UNREAD_SITE: OpenEdge = "unread-site";
/** The launcher that appends the words of its input to the command it runs. */
const INPUT_LAUNCHER = "xargs";

/**
 * Where an invocation runs the generator: the index of its program, and whether it is known to
 * run it, not only a variable that may (flag-places.ts).
 */
export interface GeneratorRun {
  readonly program: number;
  readonly isKnown: boolean;
}

/**
 * The caller findings of each generator invocation of a script: its steps, the renames of the
 * flags its callers pass, and the caller that keeps its name. `runOf` gives the run of the
 * generator in an invocation, or undefined when it runs no generator.
 */
export function callerFindings(
  script: CallerScript,
  runOf: (invocation: Invocation) => GeneratorRun | undefined,
): Map<Invocation, CallerOutcome> {
  const found = new Map<Invocation, CallerOutcome>();
  for (const invocation of script.invocations) {
    const run = runOf(invocation);
    if (run !== undefined) {
      const { program } = run;
      const outcome = graphCallerSteps(invocation, run, script);
      const input = run.isKnown ? inputSteps(invocation, program, script.locate) : [];
      found.set(invocation, { ...outcome, findings: [...input, ...outcome.findings] });
    }
  }
  return found;
}

/**
 * The step of a generator that `xargs` runs (ADR-048, twenty-first review): xargs appends the
 * words of its input to the generator's, and the tool does not read that input.
 */
function inputSteps(invocation: Invocation, program: number, locate: Locate) {
  const launchers = invocation.words.slice(0, program);
  const isFed = launchers.some(({ value }) => baseNameOf(value) === INPUT_LAUNCHER);
  const start = (invocation.words[program] as ShellWord).start;
  return isFed ? callerArgumentsSteps(start, openSet(UNREAD_SITE), locate) : [];
}
