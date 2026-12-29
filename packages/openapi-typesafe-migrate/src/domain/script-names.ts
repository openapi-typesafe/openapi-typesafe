/**
 * A word the shell expands or substitutes, whose value the tool does not read here, or a pattern
 * of script names (`concurrently "npm:gen-*"` runs each script it matches).
 */
const EXPANDED_RE = /[$`*]/;
/** The text of such a word before its first expansion or pattern sign. */
const LITERAL_START_RE = /^[^$`*?!([{@+]*/;
/** The end of an expansion or a pattern sign: `$S`, `${S}`, `$(run)`, `*`, `{a,b}`, `[ab]`. */
const EXPANSION_END_RE = /\$\w+|\$[-@#?$!]|[*?}\])`]/g;

/** Whether a script name is an expansion (`npm run $S`): the call may run any script. */
export const isExpandedName = (name: string): boolean => EXPANDED_RE.test(name);

const ANY_TEXT = "*";

/** The text an expanded name starts and ends with, whatever its expansions give. */
export interface NamePattern {
  readonly start: string;
  readonly end: string;
}

/**
 * The names an expanded name may be: `types:*` is no `lint`, and `"$ROOT/src/index.ts"` (a file
 * bun runs) is no script's name.
 */
export function namePattern(expanded: string): NamePattern {
  const start = LITERAL_START_RE.exec(expanded)?.[0] ?? "";
  const last = [...expanded.matchAll(EXPANSION_END_RE)].at(-1);
  return { start, end: last === undefined ? "" : expanded.slice(last.index + last[0].length) };
}

/** One text for all the expanded names of a pattern: `$A` and `$B` may be the same scripts. */
export const patternText = ({ start, end }: NamePattern): string => `${start}${ANY_TEXT}${end}`;

/** The patterns that calls write, found by the names they may be. */
export class NamePatterns {
  /** The ends of the patterns by their start, so a name looks up only its own prefixes. */
  readonly #ends = new Map<string, Set<string>>();

  add({ start, end }: NamePattern): void {
    this.#ends.set(start, (this.#ends.get(start) ?? new Set<string>()).add(end));
  }

  /** The texts of the patterns that may be `name`. */
  matching(name: string): string[] {
    const prefixes = Array.from({ length: name.length + 1 }, (_, length) => name.slice(0, length));
    return prefixes.flatMap((start) =>
      [...(this.#ends.get(start) ?? [])]
        .filter((end) => name.slice(start.length).endsWith(end))
        .map((end) => patternText({ start, end })),
    );
  }
}
