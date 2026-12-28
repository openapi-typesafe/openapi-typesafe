import { passingRules, readManagerInvocation } from "./manager-invocations.js";
import { type CallableScripts, type ScriptCall, scriptCalls } from "./package-script-calls.js";
import { END_OF_OPTIONS, type RunnerRules } from "./runner-rules.js";

/** A word appended to a runner's command, which shows what the runner makes of one. */
const PROBE = "-it";
/** What the runners that are no package manager make of appended words, by the words tried. */
const APPENDED_TRIALS: readonly { words: readonly string[]; rules: RunnerRules }[] = [
  { words: [PROBE], rules: ["maybe-end"] },
  { words: [END_OF_OPTIONS, PROBE], rules: ["after-end"] },
];

/**
 * The scripts that a command passes on the words appended to it, with the rules it passes them
 * on by (runner-rules.ts): a package manager's own; for any other runner (turbo, nx, a task
 * with a placeholder), the least that makes it pass a word on.
 */
export function appendedRules(
  values: readonly string[],
  scripts: CallableScripts,
): ReadonlyMap<string, RunnerRules> {
  const calls = scriptCalls(values, scripts);
  const isManaged = calls.some(({ place }) => place !== undefined);
  const manager = isManaged ? readManagerInvocation(values) : undefined;
  if (manager !== undefined) {
    const rules = passingRules(manager, values);
    return new Map(rules === undefined ? [] : calls.map(({ name }) => [name, rules]));
  }
  const wordsOf = ({ name, passed }: ScriptCall) => JSON.stringify([name, ...passed]);
  const own = new Set(calls.map(wordsOf));
  const found = new Map<string, RunnerRules>();
  for (const { words, rules } of APPENDED_TRIALS) {
    for (const probed of scriptCalls([...values, ...words], scripts)) {
      if (!own.has(wordsOf(probed)) && !found.has(probed.name)) {
        found.set(probed.name, rules);
      }
    }
  }
  return found;
}
