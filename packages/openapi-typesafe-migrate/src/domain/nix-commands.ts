import { type HostCommand, PartList } from "./host-words.js";

/**
 * The shell texts of a nix file: a `''` string set to a key that nix or devenv runs (`preBuild`,
 * `buildPhase`, `exec`) or given to a function that writes a script of it
 * (`writeShellScriptBin "name" ''…''`). An interpolation in it is a value. Every other string is
 * no command here, and a file with a string or a bracket that nothing closes is not read at all.
 */

/** The text is not read exactly, so nothing of it is. */
class UnreadText extends Error {}

const RUN_KEY_RE =
  /(?:^|[\s{;.])(?:(?:pre|post)[A-Z]\w*|\w+Phase|exec|command|script|shellHook)\s*=\s*$/;
/** The functions of nixpkgs that make a script of the string after its name. */
const SCRIPT_WRITER_RE = /\bwriteShellScript(?:Bin)?\s+"[^"\n]*"\s*$/;
/** How far before a string its key is looked for. */
const KEY_WINDOW = 80;
const SKIPPED_RE = /\s+|#[^\n]*|\/\*[\s\S]*?\*\/|[A-Za-z_][\w'-]*/y;
const COMMENT_START = "/*";
const HOLE_START = "$" + "{";
const TEXT_QUOTE = "''";
/** What stands for itself in a `''` string: two quotes, a dollar sign, an escape. */
const ESCAPED_RE = /'''|''\$|''\\[\s\S]|\$\$+(?=\{)/y;
const ESCAPES: ReadonlyMap<string, string> = new Map([
  ["'''", TEXT_QUOTE],
  ["''$", "$"],
  ["''\\n", "\n"],
  ["''\\t", "\t"],
  ["''\\r", "\r"],
]);
/** The deepest brackets that are read, so a text of brackets ends the read. */
const MAX_DEPTH = 100;

class NixReader {
  readonly found: HostCommand[] = [];
  private readonly text: string;
  private at = 0;

  constructor(text: string) {
    this.text = text;
  }

  /** Reads up to the brace that closes the `depth`th one, or to the end of the text. */
  read(depth: number): void {
    const closer = depth === 0 ? undefined : "}";
    while (this.text[this.at] !== closer) {
      if (this.at >= this.text.length || depth > MAX_DEPTH || this.text[this.at] === "}") {
        throw new UnreadText();
      }
      this.readPiece(depth);
    }
    this.at += 1;
  }

  private readPiece(depth: number): void {
    const one = this.text[this.at];
    if (this.take(SKIPPED_RE) !== undefined) {
      return;
    }
    if (this.text.startsWith(COMMENT_START, this.at)) {
      throw new UnreadText();
    }
    if (this.text.startsWith(TEXT_QUOTE, this.at)) {
      this.readText(depth);
      return;
    }
    this.at += 1;
    if (one === "{") {
      this.read(depth + 1);
    } else if (one === '"') {
      this.readString(depth);
    }
  }

  private take(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text)?.[0];
    this.at += found?.length ?? 0;
    return found;
  }

  /** Reads an interpolation, if one starts here. */
  private readHole(depth: number): boolean {
    const isHole = this.text.startsWith(HOLE_START, this.at);
    if (isHole) {
      this.at += HOLE_START.length;
      this.read(depth + 1);
    }
    return isHole;
  }

  private readString(depth: number): void {
    while (this.text[this.at] !== '"') {
      if (this.at >= this.text.length) {
        throw new UnreadText();
      }
      if (!this.readHole(depth)) {
        this.at += this.text[this.at] === "\\" ? 2 : 1;
      }
    }
    this.at += 1;
  }

  /** Reads a `''` string, a command where its key says so. */
  private readText(depth: number): void {
    const before = this.text.slice(Math.max(0, this.at - KEY_WINDOW), this.at);
    const parts = new PartList();
    this.at += TEXT_QUOTE.length;
    for (;;) {
      const start = this.at;
      const escaped = this.take(ESCAPED_RE);
      if (escaped !== undefined) {
        parts.add(ESCAPES.get(escaped) ?? escaped.replace("''\\", ""), start, this.at);
      } else if (this.take(/''/y) !== undefined) {
        break;
      } else if (this.readHole(depth)) {
        parts.open({ start, end: this.at });
      } else if (start >= this.text.length) {
        throw new UnreadText();
      } else {
        this.at += 1;
        parts.add(this.text[start] as string, start, this.at);
      }
    }
    if (RUN_KEY_RE.test(before) || SCRIPT_WRITER_RE.test(before)) {
      this.found.push({ form: "line", words: [parts.end()] });
    }
  }
}

/** The shell texts that a nix file gives nix to run (above). */
export function nixCommands(text: string): HostCommand[] {
  const reader = new NixReader(text);
  try {
    reader.read(0);
  } catch (error) {
    if (error instanceof UnreadText) {
      return [];
    }
    throw error;
  }
  return reader.found;
}
