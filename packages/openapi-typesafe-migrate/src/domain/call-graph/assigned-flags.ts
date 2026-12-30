import { closedSet } from "../closed-set.js";
import { passedFlags } from "../shell-policy/caller-arguments.js";
import type { GraphCall } from "./graph-calls.js";

/** The old flags that the variables of a call hold, as the text around the call assigns them. */

const NEWLINE = "\n";
/** A word that is one variable: `$ARGS`, `${ARGS}`, a make `$(ARGS)`. */
const VARIABLE_WORD_RE = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\}|\(([A-Za-z_]\w*)\))$/;
const QUOTES_RE = /["']/g;
const BLANKS_RE = /\s+/;
const ASSIGN = "=";
/** The characters of make's assignment operators before their `=` (`:=`, `?=`, `+=`, `!=`). */
const OPERATOR_CHARACTERS = ":?+!";
/** The words that may come before an assigned name: `export`, make's `override`, `local`. */
const DECLARERS: ReadonlySet<string> = new Set([
  ...["export", "override", "local", "readonly", "declare"],
]);

/** A name with the operator characters before its `=` taken off its end. */
function withoutOperator(word: string): string {
  let end = word.length;
  while (end > 0 && OPERATOR_CHARACTERS.includes(word[end - 1] as string)) {
    end -= 1;
  }
  return word.slice(0, end);
}

/**
 * The words the assignments of a variable in a text give it (`ARGS = -it` in a Makefile,
 * `ARGS="-it"` in a script), split at blanks: the old flags a use of it may pass are named.
 */
function assignedWords(text: string, name: string): string[] {
  return text.split(NEWLINE).flatMap((line) => {
    const [head, ...rest] = line.split(ASSIGN);
    // The operator may stand apart from the name: `ARGS := -it`.
    const words = withoutOperator((head ?? "").trimEnd())
      .trim()
      .split(BLANKS_RE);
    const target = words.at(-1) ?? "";
    const isAssignment =
      rest.length > 0 && target === name && words.slice(0, -1).every((w) => DECLARERS.has(w));
    return isAssignment ? rest.join(ASSIGN).replace(QUOTES_RE, "").split(BLANKS_RE) : [];
  });
}

/**
 * A call of another file with the old flags that the assignments in that file's text give the
 * variables its words are (`bash gen.sh $(ARGS)` after `ARGS = -it`).
 */
export function withAssignedFlags(call: GraphCall, text: string): GraphCall {
  const assigned = call.pieces.flatMap((piece) => {
    const match = piece.kind === "written" ? VARIABLE_WORD_RE.exec(piece.value) : null;
    const name = match?.[1] ?? match?.[2] ?? match?.[3];
    return name === undefined ? [] : assignedWords(text, name);
  });
  const flags = passedFlags(assigned).items;
  return flags.length === 0 ? call : { ...call, passed: closedSet(flags) };
}
