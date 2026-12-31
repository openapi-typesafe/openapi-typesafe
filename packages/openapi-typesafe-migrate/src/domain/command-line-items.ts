import type { Finding, Locate } from "./argument-findings.js";
import type { DocumentString } from "./config-documents.js";
import type { ManualStep, WordRename } from "./migration-findings.js";
import { isList, type KeyValue } from "./paired-key-values.js";
import { renamesOf } from "./shared-container-places.js";
import { PARSED_COMMAND_READER } from "./shell-policy/parsed-commands.js";
import { scriptFindings } from "./shell-policy/script-findings.js";

/**
 * An item of an exec-form list is one word that no shell splits: `args: ["npx openapi-typescript
 * api.yaml -it"]` gives the program one argument, which is a command line only where a shell
 * reads it (the image's program, or `sh -c` before it). The tool cannot tell, so an item of
 * several words that runs the generator as a command line is kept and reported with the renames
 * that reading it so gives. An item that a shell of the container reads (`["sh", "-c", "…"]`)
 * is a script, which is read as commands, and the code of an interpreter (`["node", "-e", "…"]`)
 * is no command line. The rule is the same for every exec form: YAML lists and the JSON arrays
 * of a Dockerfile's `RUN`, `CMD` and `ENTRYPOINT`. What reading the item reports besides (an
 * option with no successor, a schema too many) keeps its own step, at the item.
 */

/** One item of an exec-form list: its value, and where it is written. */
export interface CommandItem {
  readonly value: string;
  readonly start: number;
}

/** The renames that reading an item's value as shell commands gives. */
export function commandLineRenames(item: CommandItem, locate: Locate): WordRename[] {
  const { edits } = scriptFindings(item.value, locate);
  return renamesOf(
    edits.map((edit) => ({ offset: edit.start, edit })),
    item.value,
  );
}

/**
 * Whether an item's first command has more than one word: a single word is read as the word it
 * is, and code (`require('…')`) is no command of words.
 */
const holdsSeveralWords = (item: CommandItem): boolean =>
  (PARSED_COMMAND_READER.commands(item.value)[0]?.length ?? 0) > 1;

/**
 * The items that hold a command line of the generator; `isReadOtherwise` tells the items that
 * the container's commands read as a script or as code.
 */
export const commandLineItemsOf = <Item extends CommandItem>(
  items: readonly Item[],
  isReadOtherwise: (item: Item) => boolean,
  locate: Locate,
): Item[] =>
  items
    .filter((item) => !isReadOtherwise(item) && holdsSeveralWords(item))
    .filter((item) => commandLineRenames(item, locate).length > 0);

/** The list items of a container's YAML parts that hold a command line of the generator. */
export const commandLineItems = (
  parts: readonly KeyValue[],
  isReadOtherwise: (item: DocumentString) => boolean,
  locate: Locate,
): DocumentString[] =>
  commandLineItemsOf(
    parts.filter(isList).flatMap((part) => part.strings),
    isReadOtherwise,
    locate,
  );

/** One step for each item that holds a command line of the generator. */
export const commandLineItemFindings = (items: readonly CommandItem[], locate: Locate): Finding[] =>
  items.flatMap((item) => {
    const offset = item.start;
    const location = locate(offset);
    const renames = commandLineRenames(item, locate);
    const step: ManualStep = { kind: "command-line-in-item", location, renames };
    const { manualSteps } = scriptFindings(item.value, () => location);
    return [step, ...manualSteps].map((manualStep) => ({ offset, manualStep }));
  });

/**
 * The findings without the policy's step on an item that holds a command line: the item's own
 * step names that word with the renames it needs, and a step never repeats a place (ADR-048).
 */
export function withoutItemSteps(found: readonly Finding[], items: readonly CommandItem[]) {
  const starts = new Set(items.map((item) => item.start));
  return found.filter(
    (finding) => finding.manualStep?.kind !== "old-name-in-command" || !starts.has(finding.offset),
  );
}
