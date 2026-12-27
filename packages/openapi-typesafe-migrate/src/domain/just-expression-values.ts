import { concatenationOperands, type JustOperand, type JustValue } from "./just-concatenations.js";

/**
 * The values of just expressions, as just evaluates them (round 23): a string, a variable or an
 * earlier parameter, a join of those with `+`, in parentheses. A value just computes at run
 * time (a function call, an `if`, a backtick, the environment) is undefined: the tool does not
 * know it, so a word that expands it may hold anything.
 */

/** A value of a just expression, or undefined where just computes it at run time. */
export type JustText = string | undefined;

/** The value of a name where an expression reads it: a variable or an earlier parameter. */
export type NameLookup = (name: string) => JustText;

const OPEN_PAREN = "(";
const CLOSE_PAREN = ")";
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** The value of one operand of a join. */
const operandText = (operand: JustOperand, lookup: NameLookup): JustText =>
  operand.kind === "literal"
    ? operand.literal.kind === "string"
      ? operand.literal.content
      : undefined
    : lookup(operand.name);

/** The span inside one pair of parentheses around the whole value, or undefined for none. */
function innerOf(text: string, value: JustValue): JustValue | undefined {
  const written = text.slice(value.start, value.end);
  const start = value.start + (written.length - written.trimStart().length);
  const end = value.end - (written.length - written.trimEnd().length);
  if (text[start] !== OPEN_PAREN || text[end - 1] !== CLOSE_PAREN) {
    return undefined;
  }
  const literals = value.literals.filter((found) => found.start > start && found.end < end);
  return { start: start + 1, end: end - 1, literals };
}

/** The value of an expression that is one string or one name, or undefined. */
function singleText(text: string, value: JustValue, lookup: NameLookup): JustText {
  const written = text.slice(value.start, value.end).trim();
  const [literal] = value.literals;
  const isOneLiteral =
    value.literals.length === 1 &&
    literal !== undefined &&
    literal.end - literal.start === written.length;
  if (isOneLiteral) {
    return literal.kind === "string" ? literal.content : undefined;
  }
  return NAME_RE.test(written) ? lookup(written) : undefined;
}

/** The value of the just expression at `value`, reading names through `lookup`. */
export function expressionValue(text: string, value: JustValue, lookup: NameLookup): JustText {
  const inner = innerOf(text, value);
  if (inner !== undefined) {
    return expressionValue(text, inner, lookup);
  }
  const operands = concatenationOperands(text, value);
  if (operands === undefined) {
    return singleText(text, value, lookup);
  }
  const parts = operands.map((operand) => operandText(operand, lookup));
  return parts.every((part) => part !== undefined) ? parts.join("") : undefined;
}

/** The names an expression reads: its operands' names, or the one name it is. */
function namesRead(text: string, value: JustValue): string[] {
  const names: string[] = [];
  expressionValue(text, value, (name) => {
    names.push(name);
    return "";
  });
  return names;
}

/**
 * The values of a file's assignments by name, each evaluated once when first read; a name that
 * reads itself through others (a cycle, which just rejects) and a name the file does not set
 * are undefined. The names a value reads are evaluated first on an explicit stack, so a chain
 * of any length (`b := a`, `c := b`, …) does not grow the call stack.
 */
export function assignedValues(
  text: string,
  assignments: ReadonlyMap<string, JustValue>,
): NameLookup {
  const values = new AssignedValues(text, assignments);
  return (name) => values.valueOf(name);
}

/** The evaluated assignments of a file (above). */
class AssignedValues {
  private readonly text: string;
  private readonly assignments: ReadonlyMap<string, JustValue>;
  private readonly known = new Map<string, JustText>();
  /** The names a value still needs, read once per name and taken from the end. */
  private readonly pending = new Map<string, string[]>();

  constructor(text: string, assignments: ReadonlyMap<string, JustValue>) {
    this.text = text;
    this.assignments = assignments;
  }

  valueOf(name: string): JustText {
    if (!this.known.has(name)) {
      this.evaluate(name);
    }
    return this.known.get(name);
  }

  private evaluate(name: string): void {
    const stack = [name];
    const reading = new Set(stack);
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const next = this.nextNeeded(top, reading);
      if (next !== undefined) {
        stack.push(next);
        reading.add(next);
        continue;
      }
      stack.pop();
      reading.delete(top);
      this.known.set(top, this.computed(top));
    }
  }

  /** A name the value of `name` reads that is not known yet; a cycle's name is skipped. */
  private nextNeeded(name: string, reading: ReadonlySet<string>): string | undefined {
    const value = this.assignments.get(name);
    if (value === undefined) {
      return undefined;
    }
    const needed =
      this.pending.get(name) ??
      namesRead(this.text, value).filter((candidate) => this.assignments.has(candidate));
    this.pending.set(name, needed);
    let next = needed.pop();
    while (next !== undefined && (this.known.has(next) || reading.has(next))) {
      next = needed.pop();
    }
    return next;
  }

  /** The value of a name whose needed names are known; a cycle's name reads as undefined. */
  private computed(name: string): JustText {
    this.pending.delete(name);
    const value = this.assignments.get(name);
    return value === undefined
      ? undefined
      : expressionValue(this.text, value, (read) => this.known.get(read));
  }
}
