import type { Finding, Locate } from "../argument-findings.js";
import { commandRoles } from "../command-roles.js";
import { FLAG_RENAMES } from "../package-names.js";
import type { Invocation } from "../shell-invocations/invocation-finder.js";
import type { WordPart } from "../shell-lexer/word-parts.js";
import type { ShellWord } from "../shell-word-parts.js";

/**
 * Words that a caller passes to a body that runs the generator are arguments of the generator:
 * `gen() { npx openapi-typescript "$@"; }` then `gen a.yaml -it`, a make `$(call run,-it)`
 * with `$(1)` in the body, or `alias gen='npx openapi-typescript'` then `gen a.yaml -it`. The
 * tool renames the generator's name but not the caller's words, so it gives a step there
 * (ADR-048: a step unless proven safe); renaming literal caller words is future work.
 */

/** A shell positional parameter: `$@`, `$*`, `$1`, `${1:-x}`, `${@:2}`; not `$0` or `$#`. */
const POSITIONAL_RE = /^\$\{?(?:[@*]|[1-9]\d*)(?!\w)/;
/** An argument of a make `$(call …)`: `$(1)`, `${2}`, `$1`. */
const MAKE_ARGUMENT_RE = /^\$(?:[1-9]|[({][1-9]\d*[)}])$/;
const ALIAS = "alias";
const ASSIGN = "=";
/** Shell text that expands to something the tool cannot see in the caller's words. */
const EXPANSION_RE = /[$`]/;

/** Every old flag: what a caller may pass where the tool cannot see the words. */
export const OLD_FLAGS: readonly string[] = [...FLAG_RENAMES.keys()];

/** The step at a place whose caller's words reach the generator, naming the old flags. */
export const callerArgumentsStep = (
  offset: number,
  locate: Locate,
  flags: readonly string[] = OLD_FLAGS,
): Finding => ({
  offset,
  manualStep: { kind: "caller-arguments", location: locate(offset), flags },
});

/**
 * The old flags in literal words a caller passes, or every old flag when a word expands: words
 * that are all literal and name no old flag are proven safe, so they give no step.
 */
export function passedOldFlags(words: readonly string[]): readonly string[] {
  if (words.some((word) => EXPANSION_RE.test(word))) {
    return OLD_FLAGS;
  }
  return [...new Set(words.filter((word) => FLAG_RENAMES.has(word.split(ASSIGN)[0] as string)))];
}

/**
 * Whether a word is one positional parameter or make call argument as a whole (`"$@"`, `$1`,
 * `$(1)`): only then can the caller give it a flag. In `$(1).yaml` or `--out=$1` it is part of
 * a word that is no flag of the generator, whatever the caller passes.
 */
function isPositional(text: string, parts: readonly WordPart[]): boolean {
  const [part, ...rest] = parts;
  if (part === undefined || rest.length > 0) {
    return false;
  }
  const written = text.slice(part.span.start, part.span.end);
  switch (part.kind) {
    case "param":
      return POSITIONAL_RE.test(written);
    case "hole":
      return MAKE_ARGUMENT_RE.test(written);
    case "double-quoted":
      return isPositional(text, part.parts);
    default:
      return false;
  }
}

/** Whether a word after the generator in an invocation is the caller's arguments as a whole. */
export const readsCallerArguments = (invocation: Invocation, from: number): boolean =>
  invocation.lexed.slice(from).some((word) => isPositional(invocation.script.text, word.parts));

/** The names that `alias` commands of a script define. */
function aliasNames(invocations: readonly Invocation[]): Set<string> {
  const names = invocations
    .filter(({ words }) => programOf(words)?.value === ALIAS)
    .flatMap(({ words }) => words.slice(1).map((word) => word.value.split(ASSIGN)[0] as string));
  return new Set(names);
}

const programOf = (words: readonly ShellWord[]): ShellWord | undefined =>
  words[commandRoles(words).program ?? -1];

/** Whether an invocation ends the text that holds it: the caller's words follow its last one. */
const endsHeldText = ({ lexed, script }: Invocation): boolean =>
  (lexed.at(-1)?.span.end ?? 0) >= script.text.trimEnd().length;

/** The steps at the uses of an alias with extra words, or at its value when it has no use. */
function aliasUseSteps(
  alias: string,
  value: Invocation,
  others: readonly Invocation[],
  locate: Locate,
) {
  const uses = others.filter(
    ({ words, heldBy }) => heldBy === undefined && words[0]?.value === alias,
  );
  if (uses.length === 0) {
    return [callerArgumentsStep((programOf(value.words) as ShellWord).start, locate)];
  }
  return uses.flatMap(({ words }) => {
    const flags = passedOldFlags(words.slice(1).map((word) => word.value));
    return flags.length === 0
      ? []
      : [callerArgumentsStep((words[0] as ShellWord).start, locate, flags)];
  });
}

/**
 * The steps for aliases whose value ends in a generator invocation: bash appends the words of
 * each use to the value. `isGenerator` says which invocations run the generator.
 */
export function aliasFindings(
  invocations: readonly Invocation[],
  isGenerator: (invocation: Invocation) => boolean,
  locate: Locate,
): Finding[] {
  const aliases = aliasNames(invocations);
  return invocations.flatMap((invocation) => {
    const alias = invocation.heldBy?.find((name) => aliases.has(name));
    if (alias === undefined || !endsHeldText(invocation) || !isGenerator(invocation)) {
      return [];
    }
    return aliasUseSteps(alias, invocation, invocations, locate);
  });
}
