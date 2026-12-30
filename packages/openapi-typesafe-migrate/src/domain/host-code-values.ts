import { type HostValue, valueWord } from "./host-code-expressions.js";
import { anyWords } from "./host-command-texts.js";
import { appendAll } from "./list-append.js";

/**
 * What a pass over a host file adds to the value it reads (host-code-frames.ts). Any text beside
 * a string is an open part, so a value is never taken for exact by mistake.
 */

/** The methods of a string that keep its words (`"npm run gen".split()`). */
const PLAIN_METHODS: ReadonlySet<string> = new Set([
  ...["split", "strip", "trim", "splitlines", "toString", "stripIndent", "trimIndent"],
]);
/** The methods of a list that keep its words, but for those under a condition. */
const LIST_METHODS: ReadonlySet<string> = new Set(["filter", "flat", "compact", "freeze"]);
const JOIN = "join";
const FORMAT = "format";
const SPLIT = "split";
const BLANK = " ";

/** Adds a part the tool does not see: to the string of a value, or as words to its list. */
export function addOpenPart(value: HostValue, offset: number): void {
  if (value.isEnded === true) {
    return;
  }
  if (value.list !== undefined) {
    value.list.push({ parts: anyWords(offset) });
  } else if (value.parts.at(-1)?.isOpen !== true) {
    value.parts.push({ text: "", offsets: [offset], isOpen: true });
  }
}

/** Reads the name of a method of a string or a list; a list's waits for its arguments. */
export function addMethod(value: HostValue, name: string, offset: number): void {
  if (value.list !== undefined) {
    value.method = name;
  } else if (name === FORMAT) {
    value.isTemplate = true;
  } else if (!PLAIN_METHODS.has(name)) {
    addOpenPart(value, offset);
    return;
  }
  value.isEnded = true;
  value.isSplit ||= name === SPLIT;
}

/** Runs the method that a list waits for with its arguments, which end at `at`. */
export function callListMethod(value: HostValue, args: readonly HostValue[], at: number): void {
  const { method = "", list = [] } = value;
  value.method = undefined;
  if (method === JOIN) {
    const text = args[0]?.parts[0]?.text ?? BLANK;
    const between = { text, offsets: [...text].map(() => at), isOpen: false };
    value.parts = list.flatMap((word, index) => [
      ...(index === 0 ? [] : [between]),
      ...valueWord(word),
    ]);
    value.list = undefined;
  } else if (!LIST_METHODS.has(method)) {
    value.list?.push({ parts: anyWords(at) });
  }
}

/** Makes what a group holds the value around it: one value itself, else a list. */
export function addGroup(value: HostValue, group: readonly HostValue[], isTuple: boolean): void {
  const [only] = group;
  if (!isTuple && value.list === undefined && only !== undefined && group.length === 1) {
    appendAll(value.parts, only.parts);
    value.list = only.list;
  } else {
    const words = !isTuple && group.length === 1 ? (only?.list ?? group) : group;
    value.list = [...(value.list ?? []), ...words];
  }
}
