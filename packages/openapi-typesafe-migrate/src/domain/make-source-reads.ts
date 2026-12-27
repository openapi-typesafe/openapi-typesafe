/**
 * Where each read of a file is in the text that joins a Makefile and the files it includes
 * (make-includes.ts): the parts of the joined text, and the offsets each read gives.
 */

/** A part of the joined text: from the Makefile itself, or from a file it includes. */
export interface TextPart {
  readonly text: string;
  /** Where the part starts in the text of the file it comes from, as make reads that text. */
  readonly originStart: number;
  /** Where an offset of the file's text as make reads it is written in the file. */
  readonly writtenOffset: (offset: number) => number;
  /** The file the part comes from: the Makefile is `""`. */
  readonly origin: string;
  /** Which read of a file the part belongs to: a file included twice is read twice. */
  readonly read: number;
}

/** The offset in one read of a file of an offset of the joined text, or undefined. */
export type OffsetIn = (offset: number) => number | undefined;

/** One read of a file in the joined text: its number, and the offsets of the file's text. */
export interface SourceRead {
  /** The number of the read: 0 for the Makefile itself, one more for each include read. */
  readonly id: number;
  readonly offsetIn: OffsetIn;
}

/** Where a part is in the joined text. */
interface Segment {
  readonly start: number;
  readonly end: number;
  readonly part: TextPart;
}

/** The last segment that starts at or before `at`, by binary search over the ordered segments. */
function segmentAt(ofRead: readonly Segment[], at: number): Segment | undefined {
  let low = 0;
  let high = ofRead.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((ofRead[middle]?.start ?? 0) <= at) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return ofRead[low - 1];
}

/** The segment that holds `at`, among segments in the order of the joined text, or undefined. */
function segmentHolding(segments: readonly Segment[], at: number): Segment | undefined {
  const found = segmentAt(segments, at);
  return found === undefined || at >= found.end ? undefined : found;
}

/**
 * The offsets that the segments of one read give, in the text of the file it reads. The
 * segments are in the order of the joined text, so each offset is found by binary search.
 */
function sourceRead(id: number, ofRead: readonly Segment[]): SourceRead {
  const offsetIn: OffsetIn = (at) => {
    const found = segmentHolding(ofRead, at);
    return found?.part.writtenOffset(found.part.originStart + at - found.start);
  };
  return { id, offsetIn };
}

/** The segments of each read, by the file it reads, in the order of the joined text. */
function segmentsByRead(segments: readonly Segment[]) {
  const byOrigin = new Map<string, Map<number, Segment[]>>();
  for (const segment of segments) {
    const { origin, read } = segment.part;
    const reads = byOrigin.get(origin) ?? new Map<number, Segment[]>();
    const ofRead = reads.get(read) ?? [];
    ofRead.push(segment);
    byOrigin.set(origin, reads.set(read, ofRead));
  }
  return byOrigin;
}

/**
 * The reads of the joined text of `parts`: the Makefile's own, each file's, and which one holds
 * an offset.
 */
export function sourceReads(parts: readonly TextPart[]) {
  const segments: Segment[] = [];
  let offset = 0;
  for (const part of parts) {
    segments.push({ start: offset, end: offset + part.text.length, part });
    offset += part.text.length;
  }
  const byOrigin = segmentsByRead(segments);
  const readsOf = (origin: string) => [...(byOrigin.get(origin)?.entries() ?? [])];
  return {
    own: sourceRead(
      0,
      readsOf("").flatMap(([, ofRead]) => ofRead),
    ),
    readsOf: (path: string) => readsOf(path).map(([id, ofRead]) => sourceRead(id, ofRead)),
    readAt: (at: number) => segmentHolding(segments, at)?.part.read,
    originAt: (at: number) => segmentHolding(segments, at)?.part.origin,
    readIds: [...new Set(parts.map((part) => part.read))],
  };
}
