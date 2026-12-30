import type { WrittenFolder } from "./command-folders.js";
import { anyWords, type HostPart, type HostWord, openPart, pointAt } from "./host-words.js";
import { sliceCharacters } from "./source/embedded-script.js";

/**
 * The values of a program or a data file as host-code-reader.ts reads them: what a call, a list,
 * an object or a line holds, each as the words the tool can see and open parts for the rest.
 */

/** A value of the file: a string, a list, or something the tool does not see (an open string). */
export interface HostValue {
  /** The parts of a string, joined in order; none for a list. */
  parts: HostPart[];
  /** The values of a list. */
  list?: HostValue[] | undefined;
  /** The name it is set to (`cmd = …`, `"command": …`, `shell=…`). */
  key?: string | undefined;
  /** The name right before a string (`sh "…"`, a tagged template). */
  head?: string | undefined;
  /** Whether its string is a template that `%` or `format` fills. */
  isTemplate?: boolean;
  /** Whether a method or `%` ended its string: what follows up to a `+` is no part of it. */
  isEnded?: boolean;
  /** Whether its string was split into words, so what is joined to it is a word of its own. */
  isSplit?: boolean;
  /** The offset of its bracket, for a list. */
  start?: number;
  /** The method read last of a list, whose arguments follow (`[…].join(" ")`). */
  method?: string | undefined;
  /** For an object, the folder it writes (host-code-folders.ts). */
  folder?: WrittenFolder | undefined;
}

/** What a bracket holds: a call's arguments, a list, or the entries of an object or a block. */
export interface HostFrame {
  readonly opener: string;
  /** The offset of the bracket. */
  readonly start: number;
  /** The name before the bracket (`execSync(`), by its last segment. */
  readonly callee: string | undefined;
  /** The outermost names of the objects around it, and its own (`lint-staged`, `scripts`). */
  readonly keys: readonly string[];
  readonly values: HostValue[];
}

/** A `printf` or `format` place of a template string. */
const PLACEHOLDER_RE = /%\(\w+\)[sdr]|%[sdr]|\{\w*\}/g;

const slicePart = (part: HostPart, start: number, end?: number): HostPart => ({
  ...sliceCharacters(part, start, end),
  isOpen: false,
});

/** The parts of a template string, each place that is filled an open part. */
function templateParts(part: HostPart): HostPart[] {
  if (part.isOpen) {
    return [part];
  }
  const parts: HostPart[] = [];
  let from = 0;
  for (const match of part.text.matchAll(PLACEHOLDER_RE)) {
    const open = openPart(pointAt(part.offsets[match.index] ?? 0));
    parts.push(slicePart(part, from, match.index), open);
    from = match.index + match[0].length;
  }
  return [...parts, slicePart(part, from)].filter(({ isOpen, text }) => isOpen || text !== "");
}

/** The string of a value as the host joins it; a list in a list is any number of words. */
export const valueWord = ({ parts, isTemplate, list, start = 0 }: HostValue): HostWord =>
  list !== undefined
    ? anyWords(pointAt(start))
    : isTemplate === true
      ? parts.flatMap(templateParts)
      : parts;

/** Whether the tool sees characters of a value's string. */
export const isWritten = ({ parts }: HostValue): boolean => parts.some(({ isOpen }) => !isOpen);

const BLANK_RE = /\s/;
const OPEN_MARK = "\u0000";

/** Whether a value's string has more than one word: a command line, not a word of a list. */
export const isLine = ({ parts }: HostValue): boolean =>
  parts
    .map(({ isOpen, text }) => (isOpen ? OPEN_MARK : text))
    .join("")
    .split(OPEN_MARK)
    .some((text) => BLANK_RE.test(text.trim()));
