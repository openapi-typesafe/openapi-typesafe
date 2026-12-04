import type { RecipeHeader } from "./just-recipe-parameters.js";

/**
 * The order in which the recipes of a justfile run, for the files that one recipe writes and a
 * later one runs (shared-file-runs.ts): the recipes of one justfile share a file system. Just
 * runs the dependencies of a recipe before it (`run: write`) and those after `&&` after it, so
 * each recipe is ranked after its dependencies and before those after `&&`.
 */

const NAME_RE = /^@?([A-Za-z_][A-Za-z0-9_-]*)/;
const DEPENDENCY_RE = /[A-Za-z_][A-Za-z0-9_-]*/g;
/** A string argument of a dependency (`(build "x")`), whose words name no recipe. */
const STRING_RE = /"[^"\n]*"|'[^'\n]*'/g;
const AFTER = "&&";
const LINE_BREAK = "\n";

/** The recipes that a header's line names before and after `&&`. */
function dependencies(text: string, header: RecipeHeader): { before: string[]; after: string[] } {
  const lineEnd = text.indexOf(LINE_BREAK, header.end);
  const line = text.slice(header.end + 1, lineEnd === -1 ? text.length : lineEnd);
  const [before = "", ...after] = line.replace(STRING_RE, "").split(AFTER);
  const names = (part: string): string[] => part.match(DEPENDENCY_RE) ?? [];
  return { before: names(before), after: after.flatMap(names) };
}

/** The recipes of a file in the order they run: each after its dependencies. */
function runOrder(text: string, headers: readonly RecipeHeader[]): number[] {
  const byName = new Map(
    headers.map((header, index) => [
      NAME_RE.exec(text.slice(header.start, header.end))?.[1],
      index,
    ]),
  );
  const order: number[] = [];
  const visited = new Set<number>();
  const visit = (index: number | undefined): void => {
    const header = index === undefined ? undefined : headers[index];
    if (index === undefined || header === undefined || visited.has(index)) {
      return;
    }
    visited.add(index);
    const { before, after } = dependencies(text, header);
    for (const name of before) {
      visit(byName.get(name));
    }
    order.push(index);
    for (const name of after) {
      visit(byName.get(name));
    }
  };
  // A recipe runs when one that depends on it runs, so the recipes that none depends on are
  // started from first, in file order; a dependency is ranked where its dependent runs it.
  const named = new Set(
    headers.flatMap((header) => Object.values(dependencies(text, header)).flat()),
  );
  const isRoot = (index: number): boolean =>
    !named.has(NAME_RE.exec(text.slice(headers[index]?.start, headers[index]?.end))?.[1] ?? "");
  const indexes = [...headers.keys()];
  for (const index of [...indexes.filter(isRoot), ...indexes]) {
    visit(index);
  }
  return order;
}

/**
 * The rank in the run order of the recipe whose header or body holds an offset, or undefined
 * before the first recipe. A recipe holds the text from its header to the next one.
 */
export function recipeRanks(
  text: string,
  headers: readonly RecipeHeader[],
): (offset: number) => number | undefined {
  const ranks = new Map(runOrder(text, headers).map((index, rank) => [index, rank]));
  return (offset) => {
    let low = 0;
    let high = headers.length - 1;
    let found: number | undefined;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if ((headers[middle]?.start ?? 0) <= offset) {
        found = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    return found === undefined ? undefined : ranks.get(found);
  };
}
