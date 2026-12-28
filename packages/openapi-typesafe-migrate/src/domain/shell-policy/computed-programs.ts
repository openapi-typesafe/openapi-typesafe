import { appendAll } from "../list-append.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { type BuiltinReplacements, isInFunction } from "./builtin-replacements.js";
import { commandWrites, type ProgramKind, type WriteContext } from "./command-writes.js";

/**
 * What a program the run names (`$GEN a.yaml`) may run (ADR-048, sixth review of stage 1): an
 * external program cannot write the shell's variables, a function or a builtin can. It runs
 * only external programs where the program word is one expansion of a name (`$GEN`,
 * `"${GEN}"`), every write of that name in the text is a set of a literal value whose first
 * word is neither a function of the text, a name it takes over, nor a builtin that writes
 * variables, a set on every path of the script comes before the command, and the command runs
 * in the script outside every function (a function may run before that set, with the value
 * from outside). It may run a builtin that writes where a value of the name starts with one
 * (`f=read`). The writes are read with every program the run names counted as external: such a
 * program can run only a function of the text, whose own writes are in the text too.
 */

/** What the text's writes say of each name: the first words of its values, or open. */
interface NameValues {
  readonly firstWords: Set<string>;
  readonly sureSets: number[];
  isOpen: boolean;
}

/** One expansion of a name as a whole word: `$GEN`, `${GEN}`, `"$GEN"`, `"${GEN}"`. */
const ONE_EXPANSION_RE = /^("?)\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})\1$/;
const COMPUTED_RE = /[$`]/;
const SPACE_RE = /\s+/;
/** The builtins that may write a variable, run by a value's first word. */
const WRITING_BUILTINS: ReadonlySet<string> = new Set([
  ...["export", "readonly", "local", "declare", "typeset", "read", "mapfile", "readarray"],
  ...["getopts", "printf", "let", "unset", "eval", "source", ".", "trap", "alias", "enable"],
  ...["set", "shift", "wait", "builtin", "command"],
]);

/** The values of each name by the text's writes, or undefined where a write may be any name. */
function nameValues(invocations: readonly Invocation[], context: WriteContext) {
  const values = new Map<string, NameValues>();
  const of = (name: string): NameValues => {
    const known = values.get(name) ?? { firstWords: new Set(), sureSets: [], isOpen: false };
    values.set(name, known);
    return known;
  };
  for (const invocation of invocations) {
    const writes = commandWrites(invocation, context);
    if (writes.kind === "unknown") {
      return undefined;
    }
    for (const { name, value, word, isAppend } of writes.sets) {
      const named = of(name);
      named.isOpen ||= isAppend || COMPUTED_RE.test(word.raw);
      named.firstWords.add(value.trim().split(SPACE_RE)[0] ?? "");
      const isSure = invocation.isOnEveryPath && invocation.scope.kind === "script";
      appendAll(named.sureSets, isSure ? [word.start] : []);
    }
    for (const name of [...writes.ends, ...writes.unsets, ...writes.locals]) {
      of(name).isOpen = true;
    }
  }
  return values;
}

const EXTERNAL: ProgramKind = "external";
const BUILTIN: ProgramKind = "builtin";
const OPEN: ProgramKind = "open";

/** The reader of programs the run names in one text (above). */
export function programKinds(
  invocations: readonly Invocation[],
  context: WriteContext,
): (invocation: Invocation, program: number) => ProgramKind {
  const { replacements } = context;
  const values = nameValues(invocations, { ...context, programKind: () => EXTERNAL });
  const isExternal = (word: string, from: BuiltinReplacements): boolean =>
    !from.mayRunOther(word) && !WRITING_BUILTINS.has(word);
  return (invocation, program) => {
    const { words } = invocation;
    const match = ONE_EXPANSION_RE.exec(words[program]?.raw ?? "");
    const named = values?.get(match?.[2] ?? match?.[3] ?? "");
    const firstWords = [...(named?.firstWords ?? [])];
    if (firstWords.some((word) => WRITING_BUILTINS.has(word))) {
      return BUILTIN;
    }
    const start = words[0]?.start ?? 0;
    if (named === undefined || named.isOpen || isInFunction(invocation)) {
      return OPEN;
    }
    const isSet = named.sureSets.some((at) => at < start);
    return isSet && firstWords.every((word) => isExternal(word, replacements)) ? EXTERNAL : OPEN;
  };
}
