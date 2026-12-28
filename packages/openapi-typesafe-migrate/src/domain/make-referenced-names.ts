import { appendAll } from "./list-append.js";
import { referenceCloses } from "./make-reference-closes.js";

/**
 * The variables a piece of make text references, at any depth (round 25): `$(N)`, `${N}`, `$N`,
 * a substitution reference `$(N:a=b)`, the arguments of a function call
 * (`$(patsubst %,%,$(N))`), the variable `call` and `value` name (`$(call TPL,a)`), and nested
 * references. A reference whose name is itself computed (`$($(X))`) may name any variable:
 * the reading says so. The bodies of `$(eval …)` calls are kept apart, since make reads them as
 * makefile text: rule headers among them.
 */
export interface ReferencedNames {
  readonly names: Set<string>;
  /** Whether a reference's name is computed (`$($(X))`), so it may be any variable. */
  isComputed: boolean;
  /** The texts of the outermost `$(eval …)` calls, read as makefile text (each holds its own). */
  readonly evaluated: string[];
}

const DOLLAR = "$";
const OPENS: ReadonlySet<string> = new Set(["(", "{"]);
/** The name part of a reference: up to a blank (a function call), a `:` / `=`, or a `$`. */
const HEAD_RE = /[^\s:=$(){}]*/y;
const BLANK_RE = /\s/;
const EVAL = "eval";
/** The functions whose first argument is the name of a variable whose value they expand. */
const NAMING_FUNCTIONS: ReadonlySet<string> = new Set(["call", "value"]);
const ARGUMENT_SEPARATOR = ",";

/** The reference whose `$` is at `at` and whose content ends before `end`. */
interface Reference {
  readonly text: string;
  readonly at: number;
  readonly end: number;
}

/**
 * Reads one `(`/`{` reference into `found`. Only its head and, where needed, its first argument
 * are cut out: nested references are each read once, not once per enclosing reference.
 */
function readReference({ text, at, end }: Reference, isInEval: boolean, found: ReferencedNames) {
  HEAD_RE.lastIndex = at + 2;
  const head = (HEAD_RE.exec(text)?.[0] ?? "").slice(0, Math.max(0, end - at - 2));
  const after = at + 2 + head.length;
  const isCall = after < end && BLANK_RE.test(text[after] ?? "");
  if (after < end && text[after] === DOLLAR) {
    found.isComputed = true;
  } else if (isCall && head === EVAL) {
    appendAll(found.evaluated, isInEval ? [] : [text.slice(after + 1, end)]);
  } else if (isCall && NAMING_FUNCTIONS.has(head)) {
    addNamed({ text, at: after + 1, end }, found);
  } else if (!isCall && head !== "") {
    found.names.add(head);
  }
}

/**
 * Adds the variable a function names by its first argument (`$(call TPL,a)`), read from `at` up
 * to a comma; a `$` there makes the name computed, and reading stops at it.
 */
function addNamed({ text, at, end }: Reference, found: ReferencedNames): void {
  let stop = at;
  while (stop < end && text[stop] !== ARGUMENT_SEPARATOR && text[stop] !== DOLLAR) {
    stop += 1;
  }
  const name = text.slice(at, stop).trim();
  if (text[stop] === DOLLAR && stop < end) {
    found.isComputed = true;
  } else if (name !== "") {
    found.names.add(name);
  }
}

/**
 * The names `text` references (above). With `isDoubledReference`, `$$(N)` is a reference too,
 * as in a rule header after `.SECONDEXPANSION:`; otherwise `$$` is a literal dollar.
 */
export function referencedNames(text: string, isDoubledReference = false): ReferencedNames {
  const found: ReferencedNames = { names: new Set(), isComputed: false, evaluated: [] };
  const closes = referenceCloses(text);
  // Where the outermost eval body read so far ends: an eval inside it is read with it.
  let evalEnd = -1;
  for (let at = text.indexOf(DOLLAR); at !== -1; at = text.indexOf(DOLLAR, at + 1)) {
    if (text[at + 1] === DOLLAR) {
      at += isDoubledReference ? 0 : 1;
      continue;
    }
    const next = text[at + 1] ?? "";
    const close = OPENS.has(next) ? closes.get(at + 1) : undefined;
    if (close !== undefined) {
      const evaluated = found.evaluated.length;
      readReference({ text, at, end: close - 1 }, at < evalEnd, found);
      evalEnd = found.evaluated.length > evaluated ? close : evalEnd;
    } else if (next !== "" && !OPENS.has(next) && !BLANK_RE.test(next)) {
      found.names.add(next);
    }
  }
  return found;
}
