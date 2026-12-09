import type { Change, ManualStep } from "../migration-findings.js";
import { FLAG_RENAMES } from "../package-names.js";
import { scriptCalls } from "../package-script-calls.js";
import type { PackageScripts } from "../package-scripts.js";
import { findInvocations } from "../shell-invocations/invocation-finder.js";
import type { ShellWord } from "../shell-word-parts.js";
import { applyTextEdits, type TextEdit } from "../text-edits.js";
import { callerArgumentsSteps, passedFlags } from "./caller-arguments.js";

/** The scripts a package.json script may call: its own package's, and the workspace's. */
export interface ScriptScopes {
  readonly own: PackageScripts;
  readonly workspace: PackageScripts;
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
): ManualStep[] {
  const locate = () => location;
  const names = { own: scopes.own.names, workspace: scopes.workspace.names };
  return findInvocations(text).invocations.flatMap(({ words }) =>
    scriptCalls(
      words.map((word) => word.value),
      names,
    )
      .filter(({ name, isWorkspace }) =>
        (isWorkspace ? scopes.workspace : scopes.own).receivers.has(name),
      )
      .flatMap(({ passed }) => callerArgumentsSteps(0, passedFlags(passed), locate))
      .flatMap(({ manualStep }) => manualStep ?? []),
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
 * The renames of the old flags in one call of a script of the same manifest whose appended
 * words reach the generator that the tool renames them in (package-scripts.ts, `renaming`): the
 * script and its caller change together, so both stay right (ADR-048, nineteenth review). Only a
 * call of literal words whose old flags all go to that script is renamed; any other gives a step.
 */
function callRenames(text: string, words: readonly ShellWord[], scopes: ScriptScopes) {
  const names = { own: scopes.own.names, workspace: scopes.workspace.names };
  const calls = scriptCalls(
    words.map((word) => word.value),
    names,
  );
  const [only] = calls;
  const isOwnRenaming =
    calls.length === 1 &&
    only !== undefined &&
    !only.isWorkspace &&
    scopes.own.renaming.has(only.name);
  const oldFlags = words.filter((word) => FLAG_RENAMES.has(word.value));
  const passedOld = only?.passed.filter((word) => FLAG_RENAMES.has(word)).length ?? 0;
  const isRenamed =
    isOwnRenaming &&
    oldFlags.length > 0 &&
    oldFlags.length === passedOld &&
    words.every((word) => isLiteral(text, word));
  return isRenamed ? oldFlags : [];
}

/** The script's text with the old flags its calls pass on to renamed scripts renamed (above). */
export function scriptCallRenames(
  text: string,
  location: string,
  scopes: ScriptScopes,
): ScriptCallRenames {
  const flags = findInvocations(text).invocations.flatMap(({ words }) =>
    callRenames(text, words, scopes),
  );
  const edits: TextEdit[] = flags.map(({ start, end, value }) => ({
    ...{ start, end, text: FLAG_RENAMES.get(value) ?? value },
  }));
  const changes: Change[] = flags.map(({ value }) => ({
    ...{ kind: "flag-renamed", location, from: value, to: FLAG_RENAMES.get(value) ?? value },
  }));
  return { text: applyTextEdits(text, edits), changes };
}
