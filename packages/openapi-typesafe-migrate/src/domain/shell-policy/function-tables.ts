import { appendAll } from "../list-append.js";
import type { FunctionNames, FunctionTable } from "./sourced-functions.js";

/** A name a table holds, with what a call of it leaves; none where no layer defines it. */
type Entry = { readonly names: FunctionNames } | undefined;

/** Whether a table is layered and has not read the name yet. */
const isUnread = (table: FunctionTable, name: string): table is LayeredFunctions =>
  table instanceof LayeredFunctions && !table.hasRead(name);

/**
 * The functions a shell has after sourcing files, as layers (round 21): its own table first,
 * then the tables of the files it sources, in order. A name two of those define differently may
 * set any name. A layer is never copied, so a chain of sourced files that each source the next
 * costs its length, where a merged copy at each file cost the square of it; each name is looked
 * up once per table.
 */
export class LayeredFunctions implements FunctionTable {
  private readonly own: FunctionTable;
  private readonly sourced: readonly FunctionTable[];
  /** The sourced tables that are layered themselves: only they read a name before this one. */
  private readonly layeredSourced: readonly LayeredFunctions[];
  private readonly entries = new Map<string, Entry>();

  constructor(own: FunctionTable, sourced: readonly FunctionTable[]) {
    this.own = own;
    this.sourced = sourced;
    this.layeredSourced = sourced.filter((table) => table instanceof LayeredFunctions);
  }

  has(name: string): boolean {
    return this.entry(name) !== undefined;
  }

  get(name: string): FunctionNames {
    return this.entry(name)?.names;
  }

  /** Whether the name's entry is already known. */
  hasRead(name: string): boolean {
    return this.entries.has(name);
  }

  /**
   * The entry of a name, with the layers below read first on an explicit stack: a chain of
   * sourced files of any length does not grow the call stack (round 21: 8000 files overflowed it).
   */
  private entry(name: string): Entry {
    const stack: LayeredFunctions[] = [this];
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const below = top.unreadLayers(name);
      if (below.length > 0) {
        appendAll(stack, below);
        continue;
      }
      stack.pop();
      if (!top.entries.has(name)) {
        top.entries.set(name, top.layeredEntry(name));
      }
    }
    return this.entries.get(name);
  }

  /**
   * The layers this table needs that have not read the name yet; none when all have. The
   * sourced layers are needed only when the own table lacks the name (round 22: reading them
   * anyway walked the whole chain for each name, square work), and they are all given at once,
   * so a table that sources many files scans them once per name, not once per layer.
   */
  private unreadLayers(name: string): LayeredFunctions[] {
    if (this.entries.has(name)) {
      return [];
    }
    if (isUnread(this.own, name)) {
      return [this.own];
    }
    if (this.own.has(name)) {
      return [];
    }
    return this.layeredSourced.filter((table) => !table.hasRead(name));
  }

  /** The entry from the layers, which have all read the name: the own table first. */
  private layeredEntry(name: string): Entry {
    return this.own.has(name) ? { names: this.own.get(name) } : this.sourcedEntry(name);
  }

  /** The entry of the sourced tables: one definition, or any name where they differ. */
  private sourcedEntry(name: string): Entry {
    const found = this.sourced.filter((table) => table.has(name)).map((table) => table.get(name));
    const [first] = found;
    if (found.length === 0) {
      return undefined;
    }
    return { names: found.every((names) => names === first) ? first : undefined };
  }
}
