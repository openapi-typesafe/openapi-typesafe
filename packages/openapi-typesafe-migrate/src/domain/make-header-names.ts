import type { Finding, Locate } from "./argument-findings.js";
import { readMakeLines } from "./make-lines.js";
import { GENERATOR_COMMAND } from "./package-names.js";
import type { Span } from "./source/span.js";

/**
 * A variable that a rule header names (round 24): `N = openapi-typescript`, `gen: $(N)`, or with
 * `.SECONDEXPANSION` `gen: $$(N)`. Its value is a target or prerequisite name as well as a
 * command, so renaming it renames a file make looks for: `$(N):` would follow, a literal
 * `openapi-typescript:` rule would not, and a recipe's `$<` would run the new name with the old
 * flags. The rename is atomic only with every place that names the target, which the tool does
 * not prove, so an edit in such a value becomes a step at the value.
 */

/** A reference to a variable as written in a rule header: `$(N)`, `${N}`, `$$(N)`, `$N`. */
const HEADER_REFERENCE_RE = /\$\$?(?:\(([^()$:=\s]+)\)|\{([^{}$:=\s]+)\}|([A-Za-z_]))/g;

/** The names that the rule headers of a Makefile reference. */
function headerNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const rule of readMakeLines(text).rules) {
    for (const word of [...rule.targets, ...rule.prerequisites]) {
      for (const match of word.matchAll(HEADER_REFERENCE_RE)) {
        names.add(match[1] ?? match[2] ?? match[3] ?? "");
      }
    }
  }
  return names;
}

/** The values of the assignments whose names a rule header references. */
function headerValues(text: string): Span[] {
  if (!text.includes(GENERATOR_COMMAND)) {
    return [];
  }
  const names = headerNames(text);
  return readMakeLines(text)
    .assignments.filter(({ name }) => names.has(name))
    .map(({ valueStart, valueEnd }) => ({ start: valueStart, end: valueEnd }));
}

/**
 * The findings of a Makefile with each edit in the value of a variable that a rule header names
 * turned into the step for the old name there (above).
 */
export function headerNameFindings(
  text: string,
  findings: readonly Finding[],
  locate: Locate,
): Finding[] {
  const values = headerValues(text);
  if (values.length === 0) {
    return [...findings];
  }
  const isInValue = (offset: number) =>
    values.some(({ start, end }) => offset >= start && offset < end);
  return findings.map((finding) => {
    const { edit, offset } = finding;
    if (edit === undefined || !isInValue(edit.start)) {
      return finding;
    }
    const location = locate(offset);
    return {
      offset,
      manualStep: { kind: "old-name-in-command", location, word: GENERATOR_COMMAND },
    };
  });
}
