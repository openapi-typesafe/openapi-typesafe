import type { Finding, Locate } from "../argument-findings.js";
import { type OpenEdge, openSet } from "../closed-set.js";
import { commandRoles } from "../command-roles.js";
import { baseNameOf } from "../launched-words.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import { callerArgumentsSteps, passedFlags } from "./caller-arguments.js";
import { type CallerOutcome, type CallerScript, graphCallerSteps } from "./graph-caller-steps.js";

/**
 * The callers of a generator command: the call graph's (graph-caller-steps.ts), which reads
 * calls, forwards and `sh -c 'script' name words…`, and the uses of an alias, whose words
 * bash appends to its value.
 */

const ALIAS = "alias";
const NO_VISIBLE_CALLER: OpenEdge = "no-visible-caller";
/** xargs's input, which the tool does not read. */
const UNREAD_SITE: OpenEdge = "unread-site";
/** The launcher that appends the words of its input to the command it runs. */
const INPUT_LAUNCHER = "xargs";
const ASSIGN = "=";

const programIndex = (words: readonly ShellWord[]): number | undefined =>
  commandRoles(words).program;

const programOf = (words: readonly ShellWord[]): ShellWord | undefined =>
  words[programIndex(words) ?? -1];

/**
 * The caller findings of each generator invocation of a script: its steps, the renames of the
 * flags its callers pass, and the caller that keeps its name. `programOf` gives the index of the
 * generator in an invocation, or undefined when it runs no generator.
 */
export function callerFindings(
  script: CallerScript,
  programOf: (invocation: Invocation) => number | undefined,
): Map<Invocation, CallerOutcome> {
  const found = new Map<Invocation, CallerOutcome>();
  for (const invocation of script.invocations) {
    const program = programOf(invocation);
    if (program !== undefined) {
      const outcome = graphCallerSteps(invocation, program, script);
      const input = inputSteps(invocation, program, script.locate);
      found.set(invocation, { ...outcome, findings: [...input, ...outcome.findings] });
    }
  }
  return found;
}

/** The names that `alias` commands of a script define. */
function aliasNames(invocations: readonly Invocation[]): Set<string> {
  const names = invocations
    .filter(({ words }) => programOf(words)?.value === ALIAS)
    .flatMap(({ words }) => words.slice(1).map((word) => word.value.split(ASSIGN)[0] as string));
  return new Set(names);
}

/** Whether an invocation ends the text that holds it: the caller's words follow its last one. */
const endsHeldText = ({ lexed, script }: Invocation): boolean =>
  (lexed.at(-1)?.span.end ?? 0) >= script.text.trimEnd().length;

/** The steps at the uses of an alias that pass old flags, or at its value when it has no use. */
function aliasSteps(
  alias: string,
  value: Invocation,
  others: readonly Invocation[],
  locate: Locate,
) {
  const uses = others.filter(
    ({ words, heldBy }) => heldBy === undefined && words[0]?.value === alias,
  );
  if (uses.length === 0) {
    return callerArgumentsSteps(
      (programOf(value.words) as ShellWord).start,
      openSet(NO_VISIBLE_CALLER),
      locate,
    );
  }
  return uses.flatMap(({ words }) =>
    callerArgumentsSteps(
      (words[0] as ShellWord).start,
      passedFlags(words.slice(1).map((w) => w.value)),
      locate,
    ),
  );
}

/**
 * The steps for aliases whose value ends in a generator invocation, by the invocation: bash
 * appends the words of each use to the value. `isGenerator` says which invocations run the
 * generator.
 */
export function aliasFindings(
  invocations: readonly Invocation[],
  isGenerator: (invocation: Invocation) => boolean,
  locate: Locate,
): Map<Invocation, Finding[]> {
  const aliases = aliasNames(invocations);
  const found = new Map<Invocation, Finding[]>();
  for (const invocation of invocations) {
    const alias = invocation.heldBy?.find((name) => aliases.has(name));
    if (alias !== undefined && endsHeldText(invocation) && isGenerator(invocation)) {
      found.set(invocation, aliasSteps(alias, invocation, invocations, locate));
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
