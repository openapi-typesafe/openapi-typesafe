import {
  anyWords,
  type HostCommand,
  type HostPart,
  type HostWord,
  heldText,
  lookupCommand,
  openPart,
} from "./host-words.js";
import { PythonNames, splitTokens } from "./python-names.js";
import { PythonResults } from "./python-results.js";
import { type PythonToken, pythonTokens, textOf } from "./python-tokens.js";
import type { Span } from "./source/span.js";

/**
 * The commands that a Python file starts itself: the arguments of the functions of `subprocess`,
 * `os` and `asyncio` that run one. Every other string is no command here.
 */

type Tokens = readonly PythonToken[];

/**
 * How a function takes its command: a list of words (or a line, with `shell=True`), a line of a
 * shell, or each word as an argument of its own.
 */
type CommandForm = "list" | "line" | "words";

const FORMS: ReadonlyMap<string, CommandForm> = new Map([
  ["subprocess.run", "list"],
  ["subprocess.call", "list"],
  ["subprocess.check_call", "list"],
  ["subprocess.check_output", "list"],
  ["subprocess.Popen", "list"],
  ["os.system", "line"],
  ["os.popen", "line"],
  ["asyncio.create_subprocess_shell", "line"],
  ["asyncio.create_subprocess_exec", "words"],
]);
/** The function that looks a program up. */
const LOOKUP = "shutil.which";
const SPREADS: readonly string[] = ["*", "**"];
const LIST_OPENERS: readonly string[] = ["[", "("];
const SHELL_OPTION = "shell=True";
/** The deepest brackets around a call that is read, so calls in calls are not read N times. */
const MAX_DEPTH = 32;

const spanOf = (tokens: Tokens): Span => ({
  start: tokens[0]?.start ?? 0,
  end: tokens.at(-1)?.end ?? 0,
});
const isKeyword = ([, second]: Tokens): boolean => second?.text === "=";

class PythonCommands {
  private readonly tokens: Tokens;
  private readonly names: PythonNames;
  private readonly results: PythonResults;

  constructor(tokens: Tokens, text: string) {
    this.tokens = tokens;
    this.names = new PythonNames(tokens);
    this.results = new PythonResults(tokens, text);
  }

  read(): HostCommand[] {
    return this.tokens.flatMap(({ text, depth }, index) =>
      text === "(" && depth < MAX_DEPTH ? this.callAt(index) : [],
    );
  }

  /** The command of the call whose arguments the bracket at `open` opens. */
  private callAt(open: number): HostCommand[] {
    let start = open - 1;
    while (this.tokens[start - 1]?.text === "." && this.tokens[start]?.kind === "name") {
      start -= 2;
    }
    const callee = this.tokens.slice(Math.max(start, 0), open);
    const names = callee.filter(({ kind }) => kind === "name").map(({ text }) => text);
    const isName = callee[0]?.kind === "name";
    const called = isName ? (this.names.functionOf(names) ?? "") : "";
    const form = FORMS.get(called);
    if (called !== LOOKUP && form === undefined) {
      return [];
    }
    const isTested = () => this.results.isTested(start, this.closeOf(open));
    const found =
      form === undefined ? this.lookupAt(open) : this.commandOf(form, this.argumentsAt(open));
    return found.map((command) => ({ ...command, isTested }));
  }

  /** The lookup of a program by its name. */
  private lookupAt(open: number): HostCommand[] {
    const [name = [], ...others] = this.argumentsAt(open).map((value) => this.partsOf(value));
    const isPlain = others.length === 0 && name.length === 1 && name[0]?.isOpen === false;
    return isPlain ? [lookupCommand(name)] : [];
  }

  private closeOf(open: number): number {
    const depth = this.tokens[open]?.depth ?? 0;
    let close = open + 1;
    while (this.tokens[close] !== undefined && this.tokens[close]?.depth !== depth) {
      close += 1;
    }
    return close;
  }

  private argumentsAt(open: number): Tokens[] {
    const depth = this.tokens[open]?.depth ?? 0;
    return splitTokens(this.tokens.slice(open + 1, this.closeOf(open)), ",", depth + 1);
  }

  private commandOf(form: CommandForm, values: readonly Tokens[]): HostCommand[] {
    const given = values.filter((value) => !isKeyword(value));
    const [first = []] = given;
    if (form === "line" || values.some((value) => textOf(value) === SHELL_OPTION)) {
      return [{ form: "line", words: [this.partsOf(first)] }];
    }
    const words = form === "words" ? this.wordsOf(given) : this.listWords(first);
    return [{ form: "words", words }];
  }

  /** The words of a list; what follows the list (`+ flags`) is any number of words. */
  private listWords(value: Tokens): HostWord[] {
    const [open] = value;
    if (open === undefined || !LIST_OPENERS.includes(open.text)) {
      return [];
    }
    const close = value.findIndex(({ depth }, index) => index > 0 && depth === open.depth);
    const words = this.wordsOf(splitTokens(value.slice(1, close), ",", open.depth + 1));
    const rest = value.slice(close + 1);
    return rest.length === 0 ? words : [...words, anyWords(spanOf(rest))];
  }

  private wordsOf(items: readonly Tokens[]): HostWord[] {
    return items.map((item, index) => this.wordOf(item, index));
  }

  /** A word of a list; only the first may be a name that holds a program. */
  private wordOf(item: Tokens, index: number): HostWord {
    const [first] = item;
    if (first !== undefined && SPREADS.includes(first.text)) {
      return anyWords(spanOf(item));
    }
    const isName = index === 0 && item.length === 1 && first?.kind === "name";
    const program = isName ? this.names.programOf(first.text) : undefined;
    return program === undefined ? this.partsOf(item) : [heldText(program, spanOf(item))];
  }

  /** The parts of a string: strings side by side and joined by `+`, and values for the rest. */
  private partsOf(value: Tokens): HostPart[] {
    return splitTokens(value, "+", value[0]?.depth ?? 0).flatMap((operand) =>
      operand.every(({ kind }) => kind === "string")
        ? operand.flatMap(({ parts }) => parts)
        : [openPart(spanOf(operand))],
    );
  }
}

/** The commands that a Python file starts itself (above), in the order of the text. */
export const pythonCommands = (text: string): HostCommand[] =>
  new PythonCommands(pythonTokens(text), text).read();
