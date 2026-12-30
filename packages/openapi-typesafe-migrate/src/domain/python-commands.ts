import {
  anyWords,
  type HostCommand,
  type HostPart,
  type HostWord,
  heldWord,
  openPart,
} from "./host-scripts.js";
import { PythonNames, splitTokens } from "./python-names.js";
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

  constructor(tokens: Tokens) {
    this.tokens = tokens;
    this.names = new PythonNames(tokens);
  }

  read(): HostCommand[] {
    return this.tokens.flatMap(({ text, depth }, index) => {
      const isCall = text === "(" && depth < MAX_DEPTH;
      const form = isCall ? FORMS.get(this.calleeBefore(index) ?? "") : undefined;
      return form === undefined ? [] : this.commandOf(form, this.argumentsAt(index));
    });
  }

  /** The full name of the function whose arguments the bracket at `index` opens. */
  private calleeBefore(index: number): string | undefined {
    const names: string[] = [];
    let at = index - 1;
    while (this.tokens[at]?.kind === "name") {
      names.unshift(this.tokens[at]?.text ?? "");
      if (this.tokens[at - 1]?.text !== ".") {
        return this.names.functionOf(names);
      }
      at -= 2;
    }
    return undefined;
  }

  private argumentsAt(open: number): Tokens[] {
    const depth = this.tokens[open]?.depth ?? 0;
    let close = open + 1;
    while (this.tokens[close] !== undefined && this.tokens[close]?.depth !== depth) {
      close += 1;
    }
    return splitTokens(this.tokens.slice(open + 1, close), ",", depth + 1);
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
    return program === undefined ? this.partsOf(item) : [heldWord(program, spanOf(item))];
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
  new PythonCommands(pythonTokens(text)).read();
