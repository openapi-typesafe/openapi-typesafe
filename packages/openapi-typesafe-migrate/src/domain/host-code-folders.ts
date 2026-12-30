import { FOLDER_KEYS, type WrittenFolder } from "./command-folders.js";
import type { HostValue } from "./host-code-expressions.js";
import type { HostText } from "./host-command-texts.js";

/**
 * The folders that a program or a data file writes for its commands (`cwd="web"`, `{ cwd }`,
 * `dir = "web"`): the key of the nearest bracket around a command counts.
 */

const OPTIONS_KEY = "options";

/** The folder that the entries of an object write, if they do. */
export function writtenFolder(values: readonly HostValue[]): WrittenFolder | undefined {
  const named = values.find(({ key }) => key !== undefined && FOLDER_KEYS.has(key));
  if (named === undefined) {
    return undefined;
  }
  const { parts, isTemplate, list } = named;
  // A hole stays as written: a name of the root is known (command-folders.ts), any other is not.
  const texts = parts.map(({ isOpen, text, hole }) => (isOpen ? hole || undefined : text));
  const isWritten = list === undefined && isTemplate !== true && !texts.includes(undefined);
  return { path: isWritten ? texts.join("") : undefined };
}

/** The folder in the options of a call, or in an entry of that name (`"options": {"cwd": …}`). */
export const optionsFolder = (values: readonly HostValue[]): WrittenFolder | undefined =>
  values.find(({ key, folder }) => folder && (key === undefined || key === OPTIONS_KEY))?.folder;

/** The texts found in a file, each with the folder that the file writes for it. */
export class FoundTexts {
  readonly all: HostText[] = [];
  /** The indexes of the texts with no folder yet, so each is given one once. */
  private readonly open: number[] = [];

  add(text: HostText): void {
    this.open.push(this.all.length);
    this.all.push(text);
  }

  /** Gives a folder to the texts from the offset `start` on that have none. */
  startIn(start: number, startsIn: WrittenFolder): void {
    for (let at = this.open.at(-1); at !== undefined; at = this.open.at(-1)) {
      const text = this.all[at] as HostText;
      if (text.offset < start) {
        return;
      }
      this.all[at] = { ...text, startsIn };
      this.open.pop();
    }
  }
}
