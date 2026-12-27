import type { Finding } from "./argument-findings.js";
import { commandItemIndex, itemBaseName } from "./command-array-shapes.js";
import type { DocumentPlace, DocumentString } from "./config-tree.js";
import { GENERATOR_COMMAND } from "./package-names.js";
import { isContainerListItem } from "./yaml-entrypoints.js";

/**
 * A list under a command key whose items are the words of one command (round 25):
 * `run: [npx, openapi-typescript, a.yaml, -it]`, or an alias of an anchored list there
 * (`base: &cmd [...]`, `run: *cmd`). The YAML reader resolves the alias, so the items are the
 * anchored list's own strings. Read as a list of commands, the lone `openapi-typescript` item
 * was renamed and the `-it` item kept, so the command ran the new name with an old flag. The
 * items form one command (command-array-shapes.ts), whose uses in a file of no known kind the
 * tool cannot prove, so the old name gets a step and nothing in the list changes.
 */

/** The items of each list among `values`, by the list's place, in order. */
function itemsByList(values: readonly DocumentString[]): Map<DocumentPlace, DocumentString[]> {
  const lists = new Map<DocumentPlace, DocumentString[]>();
  for (const value of values) {
    const { parent, key } = value.place;
    if (parent !== undefined && typeof key === "number") {
      const items = lists.get(parent) ?? [];
      items.push(value);
      lists.set(parent, items);
    }
  }
  return lists;
}

/** The items of the lists among `values` that are one command of the old generator. */
export function execListItems(values: readonly DocumentString[]): Set<DocumentString> {
  const found = new Set<DocumentString>();
  for (const items of itemsByList(values).values()) {
    const ordered = [...items].sort((a, b) => Number(a.place.key) - Number(b.place.key));
    if (commandItemIndex(ordered.map(({ value }) => value)) !== -1) {
      for (const item of ordered) {
        found.add(item);
      }
    }
  }
  return found;
}

/**
 * The command values a file's own readers read: not an item of a container list, nor a string a
 * container command holds, nor an item of a list that is one command (above).
 */
export function ownCommandValues(
  values: readonly DocumentString[],
  containerStrings: ReadonlySet<number>,
) {
  const execItems = execListItems(values.filter((value) => !isContainerListItem(value)));
  const isOwnCommand = (value: DocumentString): boolean =>
    !isContainerListItem(value) && !containerStrings.has(value.start) && !execItems.has(value);
  return { commandValues: new Set(values.filter(isOwnCommand)), execItems };
}

/** The step at each old name among such items (above). */
export function execListSteps(
  items: ReadonlySet<DocumentString>,
  locate: (offset: number) => string,
): Finding[] {
  return [...items]
    .filter(({ value }) => itemBaseName(value) === GENERATOR_COMMAND)
    .map(({ start }) => ({
      offset: start,
      manualStep: { kind: "old-name-in-command", location: locate(start), word: GENERATOR_COMMAND },
    }));
}
