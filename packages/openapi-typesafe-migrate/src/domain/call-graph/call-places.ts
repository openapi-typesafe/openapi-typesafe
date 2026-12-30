import { pushTo } from "../list-append.js";
import { firstAfter } from "../shell-policy/function-redefinitions.js";
import type { Span } from "../source/span.js";

/**
 * Where calls stand (docs/architecture/migrate-call-graph.md, "The answer record"): a record is of
 * this call at this place, as one line may hold many calls.
 */

/** The place of a call that a reader read: its line, and its command where that is known. */
export interface CallPlace {
  readonly path: string;
  /** `path:line`, which speaks for the call where its span is not known. */
  readonly location: string;
  /** From the first word of its command to the last, in the file. */
  readonly span?: Span | undefined;
}

/** A call that a text writes: the offset of the callee's word, and the lines it may be known by. */
export interface WrittenPlace {
  readonly path: string;
  readonly at: number;
  readonly locations: ReadonlySet<string>;
}

/** The span of a command in its file; none for words a program keeps in another order. */
export function commandSpan(
  words: readonly Span[],
  offsetOf: ((index: number) => number) | undefined,
): Span | undefined {
  const last = words.at(-1);
  if (offsetOf === undefined || last === undefined) {
    return undefined;
  }
  const starts = words.map(({ start }) => offsetOf(start));
  const isInOrder = starts.every((start, index) => start >= (starts[index - 1] ?? 0));
  return isInOrder ? { start: starts[0] ?? 0, end: offsetOf(last.end - 1) + 1 } : undefined;
}

/** The span of a command, what is known of it, and the nearest command that holds it (`sh -c`). */
interface Placed<Known> extends Span {
  readonly known: Known;
  holder?: Placed<Known> | undefined;
}

/** What is known of the calls at each place of the files. */
export class CallPlaces<Known> {
  private readonly byLine = new Map<string, Known[]>();
  private readonly byPath = new Map<string, Placed<Known>[]>();
  /** The sorted starts of the commands of each file, once they are asked for. */
  private readonly starts = new Map<string, readonly number[]>();

  add({ path, location, span }: CallPlace, known: Known): void {
    if (span === undefined) {
      pushTo(this.byLine, location, known);
    } else {
      pushTo(this.byPath, path, { ...span, known });
      this.starts.delete(path);
    }
  }

  /** What is known of the commands that hold a written call. */
  at({ path, at, locations }: WrittenPlace): Known[] {
    const found = [...locations].flatMap((one) => this.byLine.get(one) ?? []);
    const next = firstAfter(this.starts.get(path) ?? this.sortedStarts(path), at);
    for (let one = this.byPath.get(path)?.[next - 1]; one !== undefined; one = one.holder) {
      if (at < one.end) {
        found.push(one.known);
      }
    }
    return found;
  }

  private sortedStarts(path: string): readonly number[] {
    const placed = this.byPath.get(path) ?? [];
    placed.sort((one, two) => one.start - two.start || two.end - one.end);
    let open: Placed<Known> | undefined;
    for (const one of placed) {
      while (open !== undefined && open.end <= one.start) {
        open = open.holder;
      }
      one.holder = open;
      open = one;
    }
    const starts = placed.map(({ start }) => start);
    this.starts.set(path, starts);
    return starts;
  }
}
