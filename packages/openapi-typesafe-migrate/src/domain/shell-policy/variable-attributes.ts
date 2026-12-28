import type { Invocation } from "../shell-invocations/found-invocations.js";
import type { ShellWord } from "../shell-word-parts.js";
import { programIndexOf } from "./command-programs.js";

/**
 * The attributes a text gives its variables with `declare`, `local` and `typeset` (ADR-048,
 * seventh review of stage 1), which change what a later write of the name does:
 *
 * - `-n`: a name reference. A write of the name writes the variable its value names: the
 *   target where the declaration gives a literal one (`declare -n r=v`), any name where the run
 *   computes it (`local -n r=$1`) or a later set names it (`declare -n r; r=v`).
 * - `-l`, `-u`, `-c`: the shell changes the case of every value set (`typeset -l v; v=-IT` sets
 *   `-it`): no set of the name is the value it is written with.
 * - `-i`: every value set is arithmetic (`declare -i n; n='v=1'` sets `v`), so a value that is
 *   not a plain number may write any name.
 *
 * An attribute counts for every write of the name in the text, before the declaration too, and
 * a name the run computes (`declare -l "$n"`) may be any name. `+n` and the other removals are
 * not read: the attribute stays, which only ends more values.
 */

/** What the attributes of one name (or of any name) say of its writes. */
export interface NameAttributes {
  readonly isReference: boolean;
  /** The variables a reference names; undefined where one is not known. */
  readonly targets: ReadonlySet<string> | undefined;
  readonly isCased: boolean;
  readonly isInteger: boolean;
}

/** The attributes of a text's names (above). */
export interface VariableAttributes {
  /** The attributes of a name, with those a declaration of a computed name gives any name. */
  readonly of: (name: string) => NameAttributes | undefined;
  /** The names given an attribute, by their own name. */
  readonly names: () => Iterable<string>;
}

/** Mutable attributes while the text is read. */
interface Gathered {
  isReference: boolean;
  targets: Set<string> | undefined;
  isCased: boolean;
  isInteger: boolean;
}

const ATTRIBUTE_BUILTINS: ReadonlySet<string> = new Set(["declare", "local", "typeset"]);
const OPTION_RE = /^-[A-Za-z]+$/;
const REFERENCE_LETTER = "n";
const CASE_LETTERS = ["l", "u", "c"];
const INTEGER_LETTER = "i";
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*/;
const COMPUTED_RE = /[$`]/;
const ASSIGN = "=";
const APPEND_MARK = "+";

/** The variable a written name stands for (`a` of `a[0]`, `v` of `v+`), or undefined. */
function variableOf(written: string): string | undefined {
  const name = NAME_RE.exec(written)?.[0];
  const rest = written.slice(name?.length ?? 0);
  const isName = rest === "" || rest === APPEND_MARK || rest.startsWith("[");
  return name !== undefined && isName ? name : undefined;
}

/** The letters of the attributes a declaration gives, or undefined where it gives none. */
function declaredLetters(words: readonly ShellWord[], program: number): string | undefined {
  if (!ATTRIBUTE_BUILTINS.has(words[program]?.value ?? "")) {
    return undefined;
  }
  const letters = words
    .slice(program + 1)
    .filter((word) => OPTION_RE.test(word.value))
    .map((word) => word.value.slice(1))
    .join("");
  const isGiven = [REFERENCE_LETTER, INTEGER_LETTER, ...CASE_LETTERS].some((letter) =>
    letters.includes(letter),
  );
  return isGiven ? letters : undefined;
}

/** The target a reference operand names (`r=v`), or undefined where it is not known. */
function targetOf(word: ShellWord): string | undefined {
  const at = word.raw.indexOf(ASSIGN);
  const written = at < 0 ? undefined : word.raw.slice(at + 1);
  if (written === undefined || COMPUTED_RE.test(written)) {
    return undefined;
  }
  return variableOf(word.value.slice(word.value.indexOf(ASSIGN) + 1));
}

/** Adds what one operand of a declaration says to the attributes of its name. */
function addOperand(gathered: Gathered, word: ShellWord, letters: string): void {
  gathered.isCased ||= CASE_LETTERS.some((letter) => letters.includes(letter));
  gathered.isInteger ||= letters.includes(INTEGER_LETTER);
  if (!letters.includes(REFERENCE_LETTER)) {
    return;
  }
  const target = targetOf(word);
  const isFirst = !gathered.isReference;
  gathered.isReference = true;
  if (target === undefined) {
    gathered.targets = undefined;
  } else if (isFirst || gathered.targets !== undefined) {
    gathered.targets = new Set([...(gathered.targets ?? []), target]);
  }
}

const gatheredNone = (): Gathered => ({
  ...{ isReference: false, targets: new Set<string>(), isCased: false, isInteger: false },
});

/** The attributes of a text's names (above), read once. */
export function variableAttributes(invocations: readonly Invocation[]): VariableAttributes {
  const named = new Map<string, Gathered>();
  let any: Gathered | undefined;
  const gatheredOf = (variable: string | undefined): Gathered => {
    if (variable === undefined) {
      any ??= gatheredNone();
      return any;
    }
    const gathered = named.get(variable) ?? gatheredNone();
    named.set(variable, gathered);
    return gathered;
  };
  for (const { words } of invocations) {
    const program = programIndexOf(words) ?? -1;
    const letters = declaredLetters(words, program);
    if (letters === undefined) {
      continue;
    }
    for (const word of words.slice(program + 1).filter((one) => !OPTION_RE.test(one.value))) {
      const isComputed = COMPUTED_RE.test(word.raw.split(ASSIGN)[0] ?? "");
      const variable = isComputed ? undefined : variableOf(word.value.split(ASSIGN)[0] ?? "");
      // A word that is no name (`--`, `5`) gives no attribute: the shell refuses it.
      if (isComputed || variable !== undefined) {
        addOperand(gatheredOf(variable), word, letters);
      }
    }
  }
  return { of: (name) => mergedAttributes(named.get(name), any), names: () => named.keys() };
}

/** The attributes of a name with those of any name. */
function mergedAttributes(
  own: Gathered | undefined,
  any: Gathered | undefined,
): NameAttributes | undefined {
  if (own === undefined || any === undefined) {
    return own ?? any;
  }
  return {
    isReference: own.isReference || any.isReference,
    targets: any.isReference ? undefined : own.targets,
    isCased: own.isCased || any.isCased,
    isInteger: own.isInteger || any.isInteger,
  };
}
