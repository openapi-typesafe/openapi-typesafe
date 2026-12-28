import { closedSet } from "../closed-set.js";
import { withKeptAt } from "../linked-renames.js";
import type { Change, ManualStep } from "../migration-findings.js";
import { FLAG_RENAMES } from "../package-names.js";
import { type PackageScripts, passedTo } from "../package-scripts.js";
import { parameterFormOf } from "../shell-lexer/parameter-forms.js";
import type { ShellWord } from "../shell-word-parts.js";
import { applyTextEdits, type TextEdit } from "../text-edits.js";
import type { CallerFlags } from "../variable-flag-steps.js";
import { callerArgumentsSteps, passedFlags } from "./caller-arguments.js";
import { type TextScriptCall, textScriptCalls } from "./script-call-targets.js";
import { expandsName } from "./text-values.js";

/** The scripts a package.json script may call: its own package's, and the workspace's. */
export interface ScriptScopes {
  readonly own: PackageScripts;
  readonly workspace: PackageScripts;
}

const namesOf = (scopes: ScriptScopes) => ({
  own: scopes.own.names,
  workspace: scopes.workspace.names,
});

/**
 * Whether a call may run a script whose appended words reach the generator: its own package's
 * script of that name, or for a moved call (script-call-targets.ts) any package's, or for a
 * call of an expanded name any script at all.
 */
function reachesGenerator(call: TextScriptCall, scopes: ScriptScopes): boolean {
  const { own, workspace } = scopes;
  if (call.isAnyScript) {
    return own.receivers.size > 0 || workspace.receivers.size > 0;
  }
  // The names a call sets flow into the script (`GEN=openapi-typescript npm run g`): where the
  // script expands one, its program may be the generator (ADR-048, twentieth review).
  const text = call.isMoved ? undefined : own.texts?.get(call.name);
  if (text !== undefined && call.assigned.some((name) => expandsName(name, text))) {
    return true;
  }
  return call.isMoved
    ? own.receivers.has(call.name) || workspace.receivers.has(call.name)
    : own.receivers.has(call.name);
}

/**
 * What a call gives the generator: all it passes where a script it may run takes unseen words at
 * a flag place, else only the old flags it writes (package-scripts.ts `passedTo`). A moved call
 * or one of an expanded name may run a script of the workspace too.
 */
function givenFlags(call: TextScriptCall, scopes: ScriptScopes) {
  const passed = passedFlags(passedWords(call));
  const { own, workspace } = scopes;
  if (call.isAnyScript) {
    return own.openReceivers.size > 0 || workspace.openReceivers.size > 0
      ? passed
      : closedSet(passed.items);
  }
  const given = passedTo(own, call.name, passed);
  return call.isMoved && given.kind === "closed" ? passedTo(workspace, call.name, passed) : given;
}

/**
 * The steps of a package.json script that passes words on to a script that runs the generator
 * (`npm run gen -- -it`, `pnpm -r gen -it`): the runner appends them to the generator's words,
 * which the tool does not rename (caller-arguments.ts). Literal words with no old flag give none.
 */
export function scriptCallSteps(
  text: string,
  location: string,
  scopes: ScriptScopes,
  keptAt: KeptAt = NONE_KEPT,
): ManualStep[] {
  const locate = () => location;
  return textScriptCalls(text, namesOf(scopes))
    .filter((call) => reachesGenerator(call, scopes))
    .flatMap((call) => {
      const at = keptAt(call.name);
      return callerArgumentsSteps(0, givenFlags(call, scopes), locate)
        .flatMap(({ manualStep }) => manualStep ?? [])
        .map((step) => (at === undefined ? step : withKeptAt(step, at)));
    });
}

/** Where a script of the manifest kept the generator's name for its callers, by its name. */
export type KeptAt = (name: string) => string | undefined;

const NONE_KEPT: KeptAt = () => undefined;

/**
 * The calls in a script's text that pass old flags to a script of the same manifest by its name
 * (`npm run gen -- -it`): each is a proven break of that script's rename, so the refusal of its
 * group (linked-renames.ts). A moved call (`npm --prefix . run gen -- -it`, `turbo run gen --
 * -it`) may run that script too, and a rename of the script alone would give it the old flags,
 * so it refuses as well (round 27: one group rule). A call of a computed name or a glob
 * (`run-p "types:* -- -it"`) may run any script of the manifest, so it refuses each of them.
 */
export function scriptCallRefusals(
  text: string,
  location: string,
  scopes: ScriptScopes,
): [string, CallerFlags][] {
  const { receivers } = scopes.own;
  return textScriptCalls(text, namesOf(scopes)).flatMap((call): [string, CallerFlags][] => {
    const names = call.isAnyScript ? [...receivers] : [call.name];
    const reached = names.filter((called) => receivers.has(called));
    const flags = passedFlags(passedWords(call)).items;
    return flags.length === 0 ? [] : reached.map((name) => [name, { location, flags }]);
  });
}

/**
 * The words a call passes on. A runner runs a script with no positional arguments, and appends
 * the words its caller passes to the script's text (ADR-048, twenty-first review), so `"$@"`
 * outside a function is empty: `if …; then npm run a -- "$@"; fi` passes nothing.
 */
const passedWords = ({ passed, isInFunction }: TextScriptCall): readonly string[] =>
  isInFunction ? passed : passed.filter((word) => !isAllArguments(word));

const DOUBLE_QUOTE = '"';

/** Whether a word is every positional argument: `"$@"`, `$*`, `"${@}"`. */
function isAllArguments(word: string): boolean {
  const isQuoted = word.length > 1 && word.startsWith(DOUBLE_QUOTE) && word.endsWith(DOUBLE_QUOTE);
  const form = parameterFormOf(isQuoted ? word.slice(1, -1) : word);
  return (
    form.kind === "positional" &&
    form.isAll &&
    form.slot.kind === "from" &&
    form.slot.position === 1
  );
}

/** A script's text with the old flags it passes on renamed, and the changes. */
export interface ScriptCallRenames {
  readonly text: string;
  readonly changes: readonly Change[];
}

/** Characters that make a word more than its own letters: an expansion, a glob, a quote. */
const NOT_LITERAL_RE = /[$`*?[\]{}~"'\\]/;

/** A word written in one piece as plain letters, whose text is its value. */
const isLiteral = (text: string, word: ShellWord): boolean =>
  word.written === undefined &&
  word.raw === word.value &&
  !NOT_LITERAL_RE.test(word.raw) &&
  text.slice(word.start, word.end) === word.raw;

/**
 * The old flags of one call of a script of the same manifest whose appended words reach the
 * generator that the tool renames them in (package-scripts.ts, `renaming`): the script and its
 * caller change together, so both stay right (ADR-048, nineteenth review). Only a call that runs
 * in its manifest's folder (script-call-targets.ts), of literal words whose old flags all go to
 * that script, is renamed; any other gives a step.
 */
function callRenames(text: string, calls: readonly TextScriptCall[], scopes: ScriptScopes) {
  const [only] = calls;
  if (calls.length !== 1 || only === undefined || only.isMoved || only.isAnyScript) {
    return [];
  }
  const oldFlags = only.words.filter((word) => FLAG_RENAMES.has(word.value));
  const passedOld = only.passed.filter((word) => FLAG_RENAMES.has(word)).length;
  const isRenamed =
    scopes.own.renaming.has(only.name) &&
    oldFlags.length > 0 &&
    oldFlags.length === passedOld &&
    only.words.every((word) => isLiteral(text, word));
  return isRenamed ? oldFlags : [];
}

/** The script's text with the old flags its calls pass on to renamed scripts renamed (above). */
export function scriptCallRenames(
  text: string,
  location: string,
  scopes: ScriptScopes,
): ScriptCallRenames {
  const byCommand = new Map<readonly ShellWord[], TextScriptCall[]>();
  for (const call of textScriptCalls(text, namesOf(scopes))) {
    byCommand.set(call.words, [...(byCommand.get(call.words) ?? []), call]);
  }
  const flags = [...byCommand.values()].flatMap((calls) => callRenames(text, calls, scopes));
  const edits: TextEdit[] = flags.map(({ start, end, value }) => ({
    ...{ start, end, text: FLAG_RENAMES.get(value) ?? value },
  }));
  const changes: Change[] = flags.map(({ value }) => ({
    ...{ kind: "flag-renamed", location, from: value, to: FLAG_RENAMES.get(value) ?? value },
  }));
  return { text: applyTextEdits(text, edits), changes };
}
