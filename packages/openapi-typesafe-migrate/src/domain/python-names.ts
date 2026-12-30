import { mayNameGenerator } from "./package-names.js";
import { type PythonToken, textOf } from "./python-tokens.js";

/**
 * What the names of a Python file stand for, as far as the file itself makes it sure: a function
 * of an imported module, or one program (`npx = shutil.which("npx") or "npx"`). A name that is
 * also set in any other way anywhere in the file (a parameter, a loop, a second value) is open.
 */

type Tokens = readonly PythonToken[];

const MEMBER = ".";
const ASSIGNMENT = "=";
/** The signs that set the names before them. */
const SETTERS: readonly string[] = [ASSIGNMENT, "+="];
const SETTER_IN_VALUE = ":=";
/** The words after which a name is set. */
const NAMING_WORDS: readonly string[] = ["def", "class", "as"];
/** The words after which every name is set, up to the word or sign that ends them. */
const TARGET_STARTS: readonly string[] = ["for", "lambda", "case"];
const TARGET_ENDS: readonly string[] = ["in", ":"];
/** The signs before a parameter of a function. */
const PARAMETER_STARTS: readonly string[] = ["(", ",", "*", "**"];
/** The words that start a block, whose first statement may stand after its colon. */
const BLOCK_RE = /^(?:async|class|def|elif|else|except|finally|for|if|try|while|with)$/;
/** What may stand beside the names of a program in the value of a variable. */
const PROGRAM_WORDS: ReadonlySet<string> = new Set(["shutil", "which", "or", MEMBER, "(", ")"]);
const PROGRAM_SUFFIX_RE = /\.(?:cmd|exe)$/;

const isSetter = ({ text, depth }: PythonToken): boolean => depth === 0 && SETTERS.includes(text);

/** The statements of a file; the header of a block is one of its own. */
function* statementsOf(tokens: Tokens): Generator<Tokens> {
  let start = 0;
  for (const [index, { kind, text, depth }] of tokens.entries()) {
    const isHeaderEnd = text === ":" && depth === 0 && BLOCK_RE.test(tokens[start]?.text ?? "");
    if (kind === "break" || isHeaderEnd) {
      yield tokens.slice(start, index);
      start = index + 1;
    }
  }
  yield tokens.slice(start);
}

/** The tokens between separators of one depth. */
export function splitTokens(tokens: Tokens, sign: string, depth: number): Tokens[] {
  const groups: PythonToken[][] = [[]];
  for (const token of tokens) {
    if (token.text === sign && token.depth === depth) {
      groups.push([]);
    } else {
      groups.at(-1)?.push(token);
    }
  }
  return groups.filter((group) => group.length > 0);
}

/** The one program that a value gives, by its name; undefined where another may be meant. */
function programIn(value: Tokens): string | undefined {
  const programs = new Set<string>();
  let isCondition = false;
  for (const { kind, text, parts } of value) {
    const isSwitch = text === "if" || text === "else";
    isCondition = isSwitch ? text === "if" : isCondition;
    if (isSwitch || isCondition) {
      continue;
    }
    if (kind === "string" && parts.length === 1 && parts[0]?.isOpen === false) {
      programs.add(parts[0].text.replace(PROGRAM_SUFFIX_RE, ""));
    } else if (!PROGRAM_WORDS.has(text)) {
      return undefined;
    }
  }
  return programs.size === 1 ? [...programs][0] : undefined;
}

export class PythonNames {
  /** The full name of each imported name (`sp` of `import subprocess as sp`). */
  private readonly imported = new Map<string, string>();
  /** The values that each name gets; undefined for one that is not a plain assignment. */
  private readonly values = new Map<string, (Tokens | undefined)[]>();

  private readonly programs = new Map<string, string | undefined>();

  constructor(tokens: Tokens) {
    for (const statement of statementsOf(tokens)) {
      const [first] = statement;
      const setters = statement.filter(isSetter);
      if (first?.text === "import" || first?.text === "from") {
        this.readImport(statement);
        continue;
      }
      const isPlain = setters.length === 1 && statement[1]?.text === ASSIGNMENT;
      if (isPlain && first?.kind === "name") {
        this.set(first.text, statement.slice(2));
      }
      this.readTargets(isPlain ? statement.slice(2) : statement);
    }
  }

  /** The full name of the function that a dotted name calls, if only an import sets it. */
  functionOf([first = "", ...members]: readonly string[]): string | undefined {
    const module = this.values.has(first) ? undefined : this.imported.get(first);
    return module === undefined ? undefined : [module, ...members].join(MEMBER);
  }

  /** The program that a name holds, whatever value it got; never the generator, which is edited. */
  programOf(name: string): string | undefined {
    if (!this.programs.has(name)) {
      this.programs.set(name, this.heldProgram(name));
    }
    return this.programs.get(name);
  }

  private heldProgram(name: string): string | undefined {
    const values = this.imported.has(name) ? [] : (this.values.get(name) ?? []);
    const programs = new Set(values.map((value) => value && programIn(value)));
    const [program] = programs;
    const isKnown = programs.size === 1 && program !== undefined && !mayNameGenerator(program);
    return isKnown ? program : undefined;
  }

  private set(name: string, value?: Tokens): void {
    const values = this.values.get(name) ?? [];
    values.push(value);
    this.values.set(name, values);
  }

  /** `import a.b as c, d` and `from a import (b as c, d)`. */
  private readImport(statement: Tokens): void {
    const isFrom = statement[0]?.text === "from";
    const at = statement.findIndex(({ text }) => text === "import");
    const names = statement.slice(at + 1).filter(({ text }) => text !== "(" && text !== ")");
    const module = isFrom ? `${textOf(statement.slice(1, at))}.` : "";
    for (const group of splitTokens(names, ",", names[0]?.depth ?? 0)) {
      const alias = group.at(-2)?.text === "as" ? group.at(-1)?.text : undefined;
      // `import a.b` sets `a` alone.
      const written = alias === undefined ? group.slice(0, 1) : group.slice(0, -2);
      const name = alias ?? textOf(written);
      const full = `${module}${textOf(written)}`;
      if (this.imported.has(name) && this.imported.get(name) !== full) {
        this.set(name);
      }
      this.imported.set(name, full);
    }
  }

  /** The names that a statement sets in any way but `name = value`. */
  private readTargets(statement: Tokens): void {
    const isFunction = statement.slice(0, 2).some(({ text }) => text === "def");
    const lastSetter = statement.findLastIndex(isSetter);
    const annotation = statement.findIndex(({ text, depth }) => text === ":" && depth === 0);
    const targetsEnd = annotation < 0 ? lastSetter : Math.min(annotation, lastSetter);
    let isLoopTarget = false;
    for (const [index, { kind, text, depth }] of statement.entries()) {
      const before = statement[index - 1]?.text ?? "";
      isLoopTarget =
        (TARGET_STARTS.includes(before) || isLoopTarget) && !TARGET_ENDS.includes(text);
      const isParameter = isFunction && depth === 1 && PARAMETER_STARTS.includes(before);
      const isTarget = !isFunction && index < targetsEnd && before !== MEMBER;
      const isNamed =
        NAMING_WORDS.includes(before) || statement[index + 1]?.text === SETTER_IN_VALUE;
      if (kind === "name" && (isParameter || isTarget || isLoopTarget || isNamed)) {
        this.set(text);
      }
    }
  }
}
