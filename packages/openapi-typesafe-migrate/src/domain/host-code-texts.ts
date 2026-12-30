import {
  type HostFrame,
  type HostValue,
  isLine,
  isWritten,
  valueWord,
} from "./host-code-expressions.js";
import { FoundTexts, optionsFolder, writtenFolder } from "./host-code-folders.js";
import { type CodeLanguage, HostCodeReader } from "./host-code-reader.js";
import { commandText, type HostText } from "./host-command-texts.js";
import { type HostCommand, type HostWord, heldText, pointAt } from "./host-words.js";
import { appendAll } from "./list-append.js";

/**
 * The shell texts of a program or a data file (docs/architecture/migrate-call-graph.md, "One
 * reading of a host file"): what the calls that run a command get (`execSync("…")`,
 * `subprocess.run([…])`, `sh '…'`), what the keys that hold one are set to (`cmd = […]`,
 * `"command": "npm", "args": […]`), and the entries of a table of commands. Every other string of
 * several words and every other list of words is shown: a message, or data the tool does not know.
 */

/** The functions of the host languages that run a command, by the last part of their name. */
const RUN_FUNCTIONS: ReadonlySet<string> = new Set([
  ...["exec", "execSync", "execAsync", "execPromise", "execFile", "execFileSync"],
  ...["spawn", "spawnSync", "execa", "execaSync", "execaCommand", "execaCommandSync", "$", "$$"],
  ...["run", "Popen", "popen", "call", "check_call", "check_output", "getoutput", "system"],
  ...["getstatusoutput", "create_subprocess_exec", "create_subprocess_shell"],
  ...["sh", "bat", "shell", "Command", "ProcessBuilder", "local", "local_resource"],
]);
/** The keys whose value is a command. */
const RUN_KEYS: ReadonlySet<string> = new Set(["run", "cmd", "command", "script", "entry"]);
/** The key of the words after the command beside it. */
const ARGUMENTS_KEY = "args";
/** The objects whose every string is a command (command-paths.ts). */
const TABLE_KEYS: ReadonlySet<string> = new Set(["commands", "lint-staged", "simple-git-hooks"]);
/** The scripts of a manifest, which its own front-end reads. */
const SCRIPTS_KEY = "scripts";
const LIST = "[";
const BLOCK = "{";
/** execa runs a template as one command: a line break in it parts two words. */
const EXECA = "execa";
const onOneLine = (line: HostWord): HostWord =>
  line.map((part) => ({ ...part, text: part.text.replaceAll("\n", " ") }));

/** What the reader is told of the file. */
export interface CodeFile {
  readonly language: CodeLanguage;
  /** Whether every string of the file is a command (`.lintstagedrc.json`). */
  readonly isTable: boolean;
  /** Whether it is a package.json, whose scripts are bodies of their own. */
  readonly isManifest: boolean;
  /** Whether it is data, whose objects write settings also where they hold no command. */
  readonly isData: boolean;
}

const hasNoList = ({ list }: HostValue): boolean => list === undefined;

/** The words that an element of a shown list may give, one condition deep. */
const conditionalWords = (value: HostValue): readonly HostValue[] =>
  value.list === undefined ? [value] : value.list.flatMap((inner) => inner.list ?? [inner]);

class CommandTexts {
  readonly found = new FoundTexts();
  private readonly file: CodeFile;

  constructor(file: CodeFile) {
    this.file = file;
  }

  private add(form: HostCommand["form"], words: readonly HostWord[], isShown: boolean): void {
    this.found.add(commandText({ form, words }, isShown));
  }

  /** Reads what a bracket holds, or one value of the top of the file. */
  readFrame(frame: HostFrame): void {
    if (this.file.isManifest && frame.keys[0] === SCRIPTS_KEY) {
      return;
    }
    this.readTexts(frame);
    const folder = this.folderIn(frame);
    if (folder !== undefined) {
      this.found.startIn(frame.start, folder);
    }
  }

  /** The folder that a bracket writes for the commands in it. */
  private folderIn({ opener, callee, values }: HostFrame) {
    const isObject = this.file.isData || values.some(({ key }) => RUN_KEYS.has(key ?? ""));
    const isPlace = callee !== undefined || (opener === BLOCK && isObject);
    return isPlace ? (writtenFolder(values) ?? optionsFolder(values)) : undefined;
  }

  private readTexts(frame: HostFrame): void {
    const isTable = this.file.isTable || frame.keys.some((key) => TABLE_KEYS.has(key));
    if (frame.callee !== undefined && RUN_FUNCTIONS.has(frame.callee)) {
      this.readCall(frame.values, false);
    } else if (frame.opener === LIST) {
      this.readList(frame.values, true);
    } else {
      const isCall = frame.callee !== undefined;
      this.readEntries(isCall ? this.withoutWords(frame.values) : frame.values, isTable);
    }
  }

  /**
   * Shows the words that a call gives a function of the file's own, which may run them as one
   * command (`start("npm", ["run", "gen"])`), and gives the arguments that are none of them.
   */
  private withoutWords(values: readonly HostValue[]): readonly HostValue[] {
    const words = values.find(({ key, list }) => key === undefined && list !== undefined);
    if (words?.list === undefined) {
      return values;
    }
    const isWord = (value: HostValue) =>
      value === words || (value.key === undefined && value.list === undefined);
    this.readCall(values.filter(isWord), true);
    const inner = words.list.filter(({ list }) => list !== undefined);
    return [...values.filter((value) => !isWord(value)), ...inner];
  }

  /** The entries of an object or a block: a command key takes the words of `args` beside it. */
  private readEntries(values: readonly HostValue[], isTable: boolean): void {
    const args = values.find(({ key }) => key === ARGUMENTS_KEY);
    const program = values.find(({ key }) => key !== undefined && RUN_KEYS.has(key));
    const hasArguments = args !== undefined && program !== undefined && isWritten(program);
    if (hasArguments) {
      this.addLine([program, ...(args.list ?? [])], args.list === undefined ? args : undefined);
    }
    for (const value of values) {
      if (!hasArguments || (value !== args && value !== program)) {
        this.readValue(value, isTable);
      }
    }
  }

  /** The text of a program with the words of its arguments: a shell may run it (vscode). */
  private addLine(values: readonly HostValue[], tail?: HostValue): void {
    const [program, ...words] = values;
    const line = program === undefined ? [] : valueWord(program);
    const blank = heldText(" ", pointAt(line[0]?.offsets[0] ?? 0));
    const rest = [...words, ...(tail === undefined ? [] : [tail])];
    const parts = rest.flatMap((word) => [blank, ...valueWord(word)]);
    this.add("line", [[...line, ...parts]], false);
  }

  private readValue(value: HostValue, isTable: boolean): void {
    const { key, head, list } = value;
    const isRun = isTable || RUN_KEYS.has(key ?? "") || RUN_FUNCTIONS.has(head ?? "");
    if (list !== undefined) {
      const isTableKey = key !== undefined && TABLE_KEYS.has(key);
      this.readList(list, !isRun && !isTableKey, isTable || isTableKey);
    } else if (isWritten(value) && (isRun || isLine(value))) {
      const line =
        head?.startsWith(EXECA) === true ? onOneLine(valueWord(value)) : valueWord(value);
      this.add("line", [line], !isRun);
    }
  }

  /** A list and the lists in it, however deep. */
  private readList(list: readonly HostValue[], isShown: boolean, isTable = false): void {
    const pending = [list];
    for (let values = pending.pop(); values !== undefined; values = pending.pop()) {
      const inner = values.flatMap((value) => (value.list === undefined ? [] : [value.list]));
      this.addList(values, isShown, isTable);
      appendAll(pending, inner);
    }
  }

  /** The strings of a list: commands of their own where one is a line, else words of one. */
  private addList(values: readonly HostValue[], isShown: boolean, isTable: boolean): void {
    const words = values.filter(hasNoList);
    if (isTable || words.some(isLine)) {
      for (const word of words.filter(isWritten)) {
        this.add("line", [valueWord(word)], isShown);
      }
    }
    // Two lines are two commands, not the words of one.
    const isOne = values.length > 1 && words.filter(isLine).length < 2;
    if (isOne && !isTable && words.some(isWritten)) {
      const shown = isShown ? values.flatMap(conditionalWords) : values;
      this.add("words", shown.map(valueWord), isShown);
    }
  }

  /**
   * The arguments of a call that runs a command: a line of a shell, a list of words, or a program
   * and its words, one by one or in a list after it (`spawn("npm", ["run", "gen"])`). Its options
   * are no words (`cwd="web"`, `{ stdio }`).
   */
  private readCall(values: readonly HostValue[], isShown: boolean): void {
    const own = values.filter(({ key }) => key === undefined || RUN_KEYS.has(key));
    const lines = own.filter((value) => hasNoList(value) && isLine(value));
    for (const value of lines) {
      this.add("line", [valueWord(value)], isShown);
    }
    const listAt = own.findIndex((value) => !hasNoList(value));
    const before = own.slice(0, listAt < 0 ? own.length : listAt);
    const words = [...before.filter((value) => !isLine(value)), ...(own[listAt]?.list ?? [])];
    if (words.some(isWritten)) {
      this.add("words", words.map(valueWord), isShown);
    }
  }
}

/** The shell texts of a program or a data file (above), in the order its brackets close. */
export function codeTexts(text: string, file: CodeFile): HostText[] {
  const texts = new CommandTexts(file);
  new HostCodeReader(text, file.language, (frame) => texts.readFrame(frame)).read();
  return texts.found.all;
}
