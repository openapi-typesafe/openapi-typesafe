import type { ManualStep } from "../migration-findings.js";
import { type CallableScripts, scriptCalls } from "../package-script-calls.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import { type BuiltinReplacements, builtinReplacements } from "./builtin-replacements.js";
import { callerArgumentsSteps, passedFlags } from "./caller-arguments.js";
import { stateChangedBefore } from "./shell-state-changes.js";
import { expandsName } from "./text-values.js";

const ASSIGNMENT_RE = /^[A-Za-z_]\w*=/;
const ASSIGN = "=";

/** The names a command's leading assignments set (`GEN=x npm run g`). */
function assignedNames({ words }: Invocation): string[] {
  const end = words.findIndex(({ value }) => !ASSIGNMENT_RE.test(value));
  const assignments = words.slice(0, end === -1 ? words.length : end);
  return assignments.map(({ value }) => value.split(ASSIGN)[0] ?? "");
}

/**
 * Whether a command runs a function, an alias or code the tool does not read in place of the
 * program its name names (`npm() { … }; npm run g`): it may run the manager anywhere. The rule
 * of replaced commands is the one of every builtin (builtin-replacements.ts); `command npm`
 * skips functions and aliases.
 */
export const isShadowed = (replacements: BuiltinReplacements, invocation: Invocation): boolean =>
  replacements.isReplaced(invocation, assignedNames(invocation).length);

/**
 * The steps of the calls that set a name another script of the manifest expands and pass it old
 * flags (`"ci": "GEN=openapi-typescript npm run g -- -it"` with `"g": "npx $GEN a.yaml"`): the
 * script's program may be the generator, which the caller names (ADR-048, twentieth review). It
 * is a value that reaches the script, not a word, so the call graph does not follow it
 * (docs/architecture/migrate-call-graph.md, "Values that reach a body without a forward piece").
 * A call the tool cannot prove to run in the manifest's folder may run another script.
 */
export function assignedCallSteps(
  text: string,
  location: string,
  scripts: ReadonlyMap<string, string>,
): ManualStep[] {
  const { invocations } = findInvocations(text);
  const changedBefore = stateChangedBefore(invocations);
  const replacements = builtinReplacements(invocations);
  const callable: CallableScripts = { own: scripts, workspace: new Set() };
  return invocations.flatMap((invocation, index) => {
    const names = assignedNames(invocation);
    if (names.length === 0 || changedBefore[index] || isShadowed(replacements, invocation)) {
      return [];
    }
    const values = invocation.words.map(({ value }) => value);
    return scriptCalls(values, callable)
      .filter(({ place }) => (place?.kind ?? "here") === "here")
      .filter(({ name }) => names.some((one) => expandsName(one, scripts.get(name) ?? "")))
      .flatMap(({ passed }) => callerArgumentsSteps(0, passedFlags(passed), () => location))
      .flatMap(({ manualStep }) => manualStep ?? []);
  });
}
