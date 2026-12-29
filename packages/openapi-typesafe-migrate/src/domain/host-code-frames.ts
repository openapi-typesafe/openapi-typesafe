import { type HostFrame, type HostValue, isLine } from "./host-code-expressions.js";
import type { HostPart } from "./host-command-texts.js";
import { appendAll } from "./list-append.js";

/**
 * The brackets and values that a pass over a host file has open (host-code-reader.ts). It proves
 * nothing about what it does not know: any text beside a string is an open part of its value, so
 * a value is never taken for exact by mistake.
 */

const LIST = "[";
const GROUP = "(";
const BLOCK = "{";
/** The methods of a string that keep its words (`"npm run gen".split()`). */
const PLAIN_METHODS: ReadonlySet<string> = new Set([
  ...["split", "strip", "trim", "splitlines", "toString", "stripIndent", "trimIndent"],
]);
const FORMAT = "format";
const SPLIT = "split";
/**
 * How many of the outermost names of the objects around it a bracket keeps beside its own, so
 * a file of N nested objects does not keep N names for each.
 */
const OUTER_KEYS = 4;
/** The words that end a value (`cmd or "npm run gen"`, `"a" if ci else "b"`). */
const SEPARATOR_WORDS: ReadonlySet<string> = new Set([
  ...["if", "else", "or", "and", "for", "in", "do", "then", "unless"],
]);

/** The frame being read, with the value at its end. */
interface OpenFrame extends HostFrame {
  value: HostValue;
}

const emptyValue = (key?: string): HostValue => ({ parts: [], key });

export class HostFrames {
  private readonly onFrame: (frame: HostFrame) => void;
  private readonly frames: OpenFrame[];
  /** The name read last, while nothing else stands after it. */
  private name: { readonly text: string; readonly start: number } | undefined;
  /** Whether a `.` stands before the next name. */
  private isMember = false;
  /** Whether a `+` waits for the rest of its value, so a line break does not end it. */
  private isJoining = false;

  /** `onFrame` gets each bracket's values when it closes, and those of the top one by one. */
  constructor(onFrame: (frame: HostFrame) => void) {
    this.onFrame = onFrame;
    this.frames = [{ opener: "", callee: undefined, keys: [], values: [], value: emptyValue() }];
  }

  private get frame(): OpenFrame {
    return this.frames.at(-1) as OpenFrame;
  }

  /** The name glued to what starts at `at` (the prefix of a string), if one is. */
  nameEndingAt(at: number): string | undefined {
    const { name } = this;
    return name !== undefined && name.start + name.text.length === at ? name.text : undefined;
  }

  /** Whether the value being read has a part already, so a `/` divides it. */
  hasValue(): boolean {
    const { value } = this.frame;
    return this.name !== undefined || value.parts.length > 0 || value.list !== undefined;
  }

  /** Adds a string to the value; the name before it is its head, or a part not seen. */
  addString(parts: readonly HostPart[], isPrefixed: boolean): void {
    const { value } = this.frame;
    if (this.name !== undefined && !isPrefixed && value.parts.length === 0) {
      value.head = this.name.text;
    } else if (!isPrefixed) {
      this.openName();
    }
    this.name = undefined;
    this.isJoining = false;
    if (value.isEnded !== true) {
      appendAll(value.parts, parts);
    }
  }

  /** Reads a name: a member of a string is its method, any other waits for what follows it. */
  addName(text: string, start: number): void {
    const { value } = this.frame;
    if (SEPARATOR_WORDS.has(text) && !this.isMember) {
      this.endValue();
    } else if (this.isMember && (value.parts.length > 0 || value.list !== undefined)) {
      this.addMethod(text, start);
    } else {
      this.name = { text, start };
    }
    this.isMember = false;
    this.isJoining = false;
  }

  private addMethod(name: string, start: number): void {
    const { value } = this.frame;
    if (name === FORMAT) {
      value.isTemplate = true;
    } else if (!PLAIN_METHODS.has(name)) {
      this.addOpen(start);
      return;
    }
    value.isEnded = true;
    value.isSplit ||= name === SPLIT;
  }

  /** The name read last is a part of the value that the tool does not see. */
  openName(): void {
    if (this.name !== undefined) {
      this.addOpen(this.name.start);
    }
    this.name = undefined;
  }

  /** Adds an open part to the value: to its string, or as a word to its list. */
  addOpen(offset: number): void {
    const { value } = this.frame;
    const open = { text: "", offsets: [offset], isOpen: true };
    if (value.isEnded === true) {
      return;
    }
    if (value.list !== undefined) {
      value.list.push({ parts: [open] });
    } else if (value.parts.at(-1)?.isOpen !== true) {
      value.parts.push(open);
    }
  }

  open(opener: string): void {
    const { name, frame } = this;
    if (opener === LIST) {
      this.openName();
    }
    this.name = undefined;
    const callee = opener === LIST ? undefined : name?.text;
    const { key } = frame.value;
    const keys = key === undefined ? frame.keys : [...frame.keys.slice(0, OUTER_KEYS), key];
    this.frames.push({ opener, callee, keys, values: [], value: emptyValue() });
    this.isJoining = false;
  }

  /** Ends the last bracket at `at`; a closing sign with no bracket open ends the value only. */
  close(at: number): void {
    this.endValue();
    if (this.frames.length === 1) {
      return;
    }
    const closed = this.frames.pop() as OpenFrame;
    if (this.keepGroup(closed)) {
      return;
    }
    this.onFrame(closed);
    if (closed.callee === undefined) {
      this.addOpen(at);
    } else {
      // A tagged template may follow a call of its options: `$({ cwd })\`npm run gen\``.
      this.name = { text: closed.callee, start: at };
    }
  }

  /** Ends the file: every bracket left open, then the value at the top. */
  end(at: number): void {
    while (this.frames.length > 1) {
      this.close(at);
    }
    this.endValue();
  }

  /**
   * Makes a list, a tuple or a value in parentheses the value of the bracket around it; false for
   * a call, an object, a block and an index (`words["gen"]`).
   */
  private keepGroup({ opener, callee, values }: OpenFrame): boolean {
    const { value } = this.frame;
    const isGroup = opener === LIST || (opener === GROUP && callee === undefined);
    if (!isGroup || value.parts.length > 0) {
      return false;
    }
    const [only] = values;
    if (opener === GROUP && only !== undefined && values.length === 1) {
      appendAll(value.parts, only.parts);
      value.list = only.list;
      return true;
    }
    value.list = [...(value.list ?? []), ...values];
    return true;
  }

  /** A line break ends a value where no bracket or `+` holds it open. */
  endLine(): void {
    const { opener } = this.frame;
    if ((opener === "" || opener === BLOCK) && !this.isJoining) {
      this.endValue();
    }
  }

  /** Ends the value being read and gives it to its bracket, or at the top to the caller. */
  endValue(): void {
    this.openName();
    this.isMember = false;
    this.isJoining = false;
    const { value } = this.frame;
    this.frame.value = emptyValue();
    if (value.parts.length > 0 || value.list !== undefined) {
      this.give(value);
    }
  }

  private give(value: HostValue): void {
    const { frame } = this;
    if (frame.opener === "") {
      this.onFrame({ ...frame, values: [value] });
    } else {
      frame.values.push(value);
    }
  }

  /** A `+`: what follows is a part of the value, after a blank where its string was split. */
  join(at: number): void {
    this.openName();
    this.isJoining = true;
    const { value } = this.frame;
    if (value.isEnded === true && value.isSplit === true) {
      value.parts.push({ text: " ", offsets: [at], isOpen: false });
    }
    value.isEnded = false;
  }

  /** A `.`: the next name is a member. */
  member(): void {
    this.isMember = true;
  }

  /** A `%` after a string fills its places; false after anything else. */
  fill(): boolean {
    const { value } = this.frame;
    if (value.parts.length === 0) {
      return false;
    }
    Object.assign(value, { isTemplate: true, isEnded: true });
    return true;
  }

  /** The value before a `=` or `:` is the name of the one after it; a type stands between. */
  key(): void {
    const { value } = this.frame;
    const [part] = value.parts;
    const written = value.parts.length === 1 && part?.isOpen === false ? part.text : undefined;
    // A line or a list is no name: it is the first branch of a `?:`, or what a `for` reads.
    const isBranch = isLine(value) || value.list !== undefined;
    const named = isBranch ? undefined : (written ?? value.head ?? this.name?.text);
    if (isBranch) {
      this.give(value);
    }
    this.frame.value = emptyValue(value.key ?? named);
    this.name = undefined;
    this.isJoining = true;
  }
}
