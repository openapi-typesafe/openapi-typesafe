import type { AppendedValue } from "./argument-findings.js";
import type { UnreadCall } from "./make-unread-calls.js";
import { commandStart, type ShellCommand } from "./shell-word-parts.js";

/**
 * What a joined Makefile runs, grouped by the read of a file it starts in. A file is placed in
 * each read of it, and a Makefile may include thousands of files: grouping once keeps the work
 * linear, where a filter of all commands for each read grew with files times commands.
 */

/** The commands, appended values and unread calls of a joined Makefile, or of one read. */
export interface ReadItems {
  readonly commands: readonly ShellCommand[];
  readonly appended: readonly AppendedValue[];
  readonly unreadCalls: readonly UnreadCall[];
}

interface GroupedItems {
  readonly commands: ShellCommand[];
  readonly appended: AppendedValue[];
  readonly unreadCalls: UnreadCall[];
}

const NO_ITEMS: ReadItems = { commands: [], appended: [], unreadCalls: [] };

/**
 * The items of each read, by its number, built on the first call. `readAt` gives the read whose
 * text holds an offset of the joined text; an item that starts in none belongs to no read.
 */
export function itemsByRead(
  items: ReadItems,
  readAt: (offset: number) => number | undefined,
): (read: number) => ReadItems {
  let groups: Map<number, GroupedItems> | undefined;
  const groupOf = (offset: number): GroupedItems | undefined => {
    const read = readAt(offset);
    if (read === undefined || groups === undefined) {
      return undefined;
    }
    const group = groups.get(read) ?? { commands: [], appended: [], unreadCalls: [] };
    groups.set(read, group);
    return group;
  };
  return (read) => {
    if (groups === undefined) {
      groups = new Map();
      for (const command of items.commands) {
        groupOf(commandStart(command))?.commands.push(command);
      }
      for (const value of items.appended) {
        groupOf(commandStart(value.words))?.appended.push(value);
      }
      for (const call of items.unreadCalls) {
        groupOf(call.start)?.unreadCalls.push(call);
      }
    }
    return groups.get(read) ?? NO_ITEMS;
  };
}
