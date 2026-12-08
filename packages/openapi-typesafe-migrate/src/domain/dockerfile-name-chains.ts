import { FLAG_RENAMES } from "./package-names.js";
import { pathValueChange } from "./shell-policy/search-path.js";

/**
 * The values a chain of sets of one name gives, where each set adds to the one before it
 * (`ENV PATH=/a:$PATH` in each of many stages): one set of each kind that the readers of a use
 * decide by (value-classes.ts: an expansion, the old flags it holds, what a PATH search finds
 * there), which decides as all of them would. Each set keeps the summary of its chain, built
 * from the one before it, so a chain of N sets costs N however many instructions read it.
 */

const PATH_NAME = "PATH";
const REFERENCE_RE = /\$\{?([A-Za-z_][A-Za-z0-9_]*)/g;
const EXPANSION_RE = /\$/;
const WORD_SPLIT_RE = /[\s"'=]+/;
/** Where a RUN searches PATH: project files are not in the image, so a project folder is open. */
const IMAGE_SITE = { folders: [""] };

/** A set in a chain: its name, its value as written, and the set its value adds to. */
export interface ChainSet {
  readonly name: string;
  readonly text: string;
  /** Whether the build may give the name another value (an `ARG` default). */
  readonly isOpen?: boolean;
}

/** The names that `$NAME` and `${NAME}` of a text name. */
export const namesIn = (text: string): string[] =>
  [...text.matchAll(REFERENCE_RE)].map((match) => match[1] ?? "");

/** The kind of a value that the readers of a use decide by. */
function kindOf({ name, text, isOpen }: ChainSet): string {
  const flags = [...new Set(text.split(WORD_SPLIT_RE).filter((word) => FLAG_RENAMES.has(word)))];
  const search = name === PATH_NAME ? pathValueChange(text, IMAGE_SITE) : "";
  return JSON.stringify([EXPANSION_RE.test(text), flags.sort(), search, isOpen === true]);
}

/** The summaries of the chains of sets, kept per set. */
export class NameChains<Set extends ChainSet> {
  private readonly summaries = new Map<Set, ReadonlyMap<string, Set>>();
  private readonly before: (set: Set) => Set | undefined;

  /** `before` gives the set of the same name that a set's value adds to, if it names it. */
  constructor(before: (set: Set) => Set | undefined) {
    this.before = before;
  }

  /** One set of each kind among a set and the sets its chain adds to, the latest first. */
  summaryOf(set: Set): readonly Set[] {
    const chain: Set[] = [];
    for (let at: Set | undefined = set; at !== undefined && !this.summaries.has(at); ) {
      chain.push(at);
      at = namesIn(at.text).includes(at.name) ? this.before(at) : undefined;
    }
    for (const at of chain.reverse()) {
      const earlier = namesIn(at.text).includes(at.name) ? this.before(at) : undefined;
      const kinds = new Map(earlier === undefined ? [] : this.summaries.get(earlier));
      kinds.set(kindOf(at), at);
      this.summaries.set(at, kinds);
    }
    return [...(this.summaries.get(set)?.values() ?? [])];
  }
}
