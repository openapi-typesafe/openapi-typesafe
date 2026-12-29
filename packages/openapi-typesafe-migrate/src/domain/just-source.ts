import { lastStartAt } from "./just-joined-values.js";
import { lineLocator } from "./text-lines.js";

/**
 * The text of a just module (docs/architecture/migrate-call-graph.md, "Just front-end"): just
 * reads the files an `import` names as if their text stood in the root file, so settings,
 * variables, aliases and recipes belong to all of them. The files are joined into one text, and
 * every reader of just reads that text; an offset of it is a place in one of the files.
 */

/** A file of a module: its text, and where that starts in the text of the module. */
export interface JustPart {
  readonly path: string;
  readonly text: string;
  readonly start: number;
  /** Whether no file of the project imports it. */
  readonly isRoot: boolean;
}

const SEPARATOR = "\n";

/** The joined text of the files of one module (above). */
export class JustSource {
  readonly parts: readonly JustPart[];
  readonly text: string;
  /** The path of the module: its last file, which is a root where it has one. */
  readonly path: string;
  private readonly starts: readonly number[];
  private lineOf: ((offset: number) => number) | undefined;

  /** The files in the order just lets a later value win: the imported ones before their root. */
  constructor(files: readonly Omit<JustPart, "start">[]) {
    let start = 0;
    this.parts = files.map((file) => {
      const part = { ...file, start };
      start += file.text.length + SEPARATOR.length;
      return part;
    });
    this.text = files.map(({ text }) => text).join(SEPARATOR);
    this.path = files.at(-1)?.path ?? "";
    this.starts = this.parts.map((part) => part.start);
  }

  /** The file that holds an offset. */
  partAt(offset: number): JustPart {
    return this.parts[Math.max(0, lastStartAt(this.starts, offset))] as JustPart;
  }

  /** The file of an offset, and the offset in that file. */
  placeOf(offset: number): { readonly path: string; readonly at: number } {
    const { path, start } = this.partAt(offset);
    return { path, at: offset - start };
  }

  /** `path:line` of an offset. */
  readonly locate = (offset: number): string => {
    this.lineOf ??= lineLocator(this.text);
    const { path, start } = this.partAt(offset);
    return `${path}:${this.lineOf(offset) - this.lineOf(start) + 1}`;
  };

  /**
   * The names that files of the module define in different ways where it has several roots: just
   * reads each root with its own, so the value of a name in a shared file is not known.
   */
  ambiguousNames(
    definitions: readonly { readonly name: string; readonly value: string }[],
  ): ReadonlySet<string> {
    if (this.parts.filter(({ isRoot }) => isRoot).length < 2) {
      return NO_NAMES;
    }
    const first = new Map<string, string>();
    const found = new Set<string>();
    for (const { name, value } of definitions) {
      const known = first.get(name) ?? value;
      first.set(name, known);
      if (known !== value) {
        found.add(name);
      }
    }
    return found;
  }
}

const NO_NAMES: ReadonlySet<string> = new Set();

/** The module of one file read alone. */
export const singleSource = (path: string, text: string): JustSource =>
  new JustSource([{ path, text, isRoot: true }]);
