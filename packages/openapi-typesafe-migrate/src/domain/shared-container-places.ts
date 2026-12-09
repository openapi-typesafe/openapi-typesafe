import { type Finding, type Locate, withoutValue } from "./argument-findings.js";
import type { DocumentString } from "./config-documents.js";
import type { ManualStep, WordRename } from "./migration-findings.js";

/**
 * A YAML anchor gives the same text to every map that uses it, through an alias (`command:
 * *args`) or a merge key (`<<: *args`), so one place of the file can be the command of several
 * containers. Each container reads it with its own entrypoint; an edit there changes it for all
 * of them. So a place is edited only when every container that runs it reads it the same way;
 * otherwise its renames are one manual step. The anchor's own map counts as one of them when it
 * is a whole container (it pairs an entrypoint with a command); a map that holds only one part
 * (`x-args: &args { command: […] }`) is a part that the maps using it complete.
 */

/** What one container found, and the strings of its entrypoint and command it found it in. */
export interface PlaceReading {
  readonly findings: readonly Finding[];
  readonly places: readonly DocumentString[];
  /** Whether the container pairs an entrypoint with a command. */
  readonly isPaired: boolean;
}

/** One reading of a place: the reading, its own strings there, and what it finds there. */
interface PlaceRead {
  readonly reading: PlaceReading;
  /** The first of its strings at the place, and all of them. */
  readonly first: DocumentString;
  readonly strings: DocumentString[];
  readonly findings: Finding[];
}

/** The readings of one place, and how many containers read it. */
interface PlaceReaders {
  readonly place: DocumentString;
  readonly reads: PlaceRead[];
  containers: number;
}

/** The index of the last place that starts at or before an offset, in places sorted by start. */
function placeIndexOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    [low, high] = (starts[middle] ?? 0) <= offset ? [middle, high] : [low, middle - 1];
  }
  return low;
}

/**
 * A reading's strings and findings at each place it reads, by the place's start: each finding is
 * placed once (binary search), and a place the reading lists twice keeps both strings.
 */
function readsByStart(reading: PlaceReading): Map<number, PlaceRead> {
  const byStart = new Map<number, PlaceRead>();
  for (const place of reading.places) {
    const found = byStart.get(place.start) ?? { reading, first: place, strings: [], findings: [] };
    found.strings.push(place);
    byStart.set(place.start, found);
  }
  const sorted = [...reading.places].sort((left, right) => left.start - right.start);
  const starts = sorted.map(({ start }) => start);
  for (const finding of reading.findings) {
    const place = sorted[placeIndexOf(starts, finding.offset)];
    if (place !== undefined && finding.offset >= place.start && finding.offset < place.end) {
      byStart.get(place.start)?.findings.push(finding);
    }
  }
  return byStart;
}

/**
 * The places that more than one container reads, each with its readings. Containers that share
 * a reading (shared-container-readings.ts) give it once, so the work is in the readings, not in
 * the containers that use them.
 */
function sharedPlaces(readings: readonly PlaceReading[]): PlaceReaders[] {
  const byStart = new Map<number, PlaceReaders>();
  const counts = new Map<PlaceReading, number>();
  for (const reading of readings) {
    counts.set(reading, (counts.get(reading) ?? 0) + 1);
  }
  for (const [reading, containers] of counts) {
    for (const [start, read] of readsByStart(reading)) {
      const place = read.first;
      const found = byStart.get(start) ?? { place, reads: [], containers: 0 };
      found.reads.push(read);
      found.containers += containers * read.strings.length;
      byStart.set(start, found);
    }
  }
  return [...byStart.values()].filter(({ containers }) => containers > 1);
}

/** What a reading finds at a place, as one key that two equal readings share. */
const readingKey = (findings: readonly Finding[]): string =>
  JSON.stringify(
    findings
      .map(({ edit, change, manualStep }) =>
        JSON.stringify({ edit, change: withoutValue(change), manualStep }),
      )
      .sort(),
  );

/** What the readings of the shared places give: findings to drop, and steps to add. */
interface SharedOutcome {
  readonly dropped: Set<Finding>;
  readonly steps: Finding[];
}

/** The renames that the edits of some readings make at a place, each once. */
export function renamesOf(findings: readonly Finding[], text: string): WordRename[] {
  const renames = findings.flatMap(({ edit }) =>
    edit === undefined ? [] : [{ from: text.slice(edit.start, edit.end), to: edit.text }],
  );
  return [...new Map(renames.map((rename) => [JSON.stringify(rename), rename])).values()];
}

/**
 * One shared place: a part that the anchor's own map holds alone is read in the maps that use
 * it; where the others differ, their edits there become one step.
 */
function readShared({ place, reads }: PlaceReaders, context: SharedContext): void {
  const isPart = ({ reading, strings }: PlaceRead): boolean =>
    !reading.isPaired && strings.includes(place) && context.written.has(place);
  const parts = reads.filter(isPart);
  const counted = reads.filter((read) => !isPart(read));
  for (const finding of parts.flatMap(({ findings }) => findings)) {
    context.outcome.dropped.add(finding);
  }
  const found = counted.map(({ findings }) => findings);
  if (new Set(found.map(readingKey)).size <= 1) {
    return;
  }
  const edits = found.flat().filter(({ edit }) => edit !== undefined);
  for (const finding of edits) {
    context.outcome.dropped.add(finding);
  }
  const renames = renamesOf(edits, context.text);
  if (renames.length > 0) {
    const location = context.locate(place.start);
    const manualStep: ManualStep = { kind: "shared-container-text", location, renames };
    context.outcome.steps.push({ offset: place.start, manualStep });
  }
}

/** What reading the shared places needs: the text, its places, and the outcome so far. */
interface SharedContext {
  readonly text: string;
  readonly locate: Locate;
  /** The strings where they are written, not where an alias or a merge key gives them again. */
  readonly written: ReadonlySet<DocumentString | undefined>;
  readonly outcome: SharedOutcome;
}

/**
 * The findings of the containers, where a place that several of them read is edited only when
 * they all read it the same way. `written` holds each string where it is written.
 */
export function sharedPlaceFindings(
  readings: readonly PlaceReading[],
  context: Omit<SharedContext, "outcome">,
): Finding[] {
  const outcome: SharedOutcome = { dropped: new Set(), steps: [] };
  for (const shared of sharedPlaces(readings)) {
    readShared(shared, { ...context, outcome });
  }
  const kept = [...new Set(readings)].flatMap(({ findings }) =>
    findings.filter((finding) => !outcome.dropped.has(finding)),
  );
  return [...kept, ...outcome.steps];
}
