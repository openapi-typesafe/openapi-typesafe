import type { MakefileText } from "./make-file-lines.js";
import { type IncludeValues, includeValues } from "./make-include-values.js";
import { includedProjectPaths } from "./make-include-words.js";
import { makeText } from "./make-line-ends.js";
import { type MakeInclude, readMakeLines } from "./make-lines.js";
import { mayBeMade } from "./make-remade-files.js";
import type { FolderEntriesAt } from "./make-wildcards.js";
import { NO_WORK_METER, type WorkMeter } from "./work-meter.js";

/**
 * The files that a Makefile includes (`include tools.mk`, `-include`, `sinclude`). Make reads an
 * included file in place of the directive, so its assignments come between those before and
 * after it. The tool reads a Makefile with the text of each file it includes put after the
 * directive, also of the files those include, as one text; the parts of the Makefile itself
 * keep their offsets through `ownOffset`, and each read of an included file through `readsOf`,
 * so that file is migrated with the values of the Makefile that includes it. The files of a line
 * are found as make finds them (make-include-words.ts): its references expanded with the values
 * of the text before it, its wildcards matched against the folders on disk. A line with a word
 * the tool cannot know, a path outside the project, or a file the project does not have is not
 * read: such a file may set any variable, so the values after it may come from outside
 * (make-values.ts), and the Makefile reads files the tool does not know (`hasUnreadInclude`).
 */

/** The files a Makefile can include: their text, and the folder entries a wildcard matches. */
export interface IncludedFiles {
  readonly includedText: (path: string) => string | undefined;
  readonly folderEntries: FolderEntriesAt;
  /** Whether the project lists a path. */
  readonly isListed: (path: string) => boolean;
  /** The project paths where no file is, which an include passes over (make-remade-files.ts). */
  readonly missingPaths: ReadonlySet<string>;
  /** Gets the steps of reading the Makefiles (work-meter.ts); none counts them by default. */
  readonly meter?: WorkMeter;
}

const SEPARATOR = "/";
const LINE_BREAK = "\n";
const NOT_LINE_BREAK_RE = /[^\n]/g;
const BLANK = " ";

/** The folder of a project path, `""` for the project folder. */
export const folderOf = (path: string): string =>
  path.split(SEPARATOR).slice(0, -1).join(SEPARATOR);

/** A part of the joined text: from the Makefile itself, or from a file it includes. */
interface TextPart {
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

/** What splicing the includes of a Makefile builds, in the order make reads it. */
interface SpliceContext {
  readonly folder: string;
  readonly files: IncludedFiles;
  /** The number of included files read so far; the Makefile itself is read 0. */
  readonly reads: { count: number };
  readonly parts: TextPart[];
  readonly joined: JoinedText;
  /** The project paths that the include lines name, read or not. */
  readonly requested: Set<string>;
  /** The folders whose entries a wildcard needs and `files` does not have. */
  readonly requestedFolders: Set<string>;
  readonly unread: { hasInclude: boolean };
  readonly values: IncludeValues;
  /** The missing files that an `-include` passed over. */
  readonly passedOver: Set<string>;
  readonly meter: WorkMeter;
}

/** The joined text of the parts so far, and where the text of another file starts in it. */
interface JoinedText {
  text: string;
  readonly fileStarts: Set<number>;
}

/** Put a part after the others, in the parts and in their joined text. */
function addPart(context: SpliceContext, part: TextPart): void {
  const { joined, parts } = context;
  if (parts.length > 0 && parts.at(-1)?.origin !== part.origin) {
    joined.fileStarts.add(joined.text.length);
  }
  parts.push(part);
  joined.text += part.text;
}

/**
 * Whether make reads nothing for a path an include line names: no file is there. An `-include`
 * passes over it; a plain `include` stops make before any recipe runs, so neither runs the
 * commands the tool migrates. A file a rule may make is read after all (remadeFiles).
 */
const isPassedOver = (path: string, files: IncludedFiles): boolean => files.missingPaths.has(path);

/** The texts an include line reads, or undefined when one of its files is not read. */
function includedTexts(include: MakeInclude, context: SpliceContext, seen: readonly string[]) {
  const paths = includedProjectPaths(include.paths, {
    folder: context.folder,
    folderEntries: context.files.folderEntries,
    requestFolders: (folders) => {
      for (const folder of folders) {
        context.requestedFolders.add(folder);
      }
    },
    valueTexts: () => context.values(context.joined),
  });
  const found = (paths ?? []).flatMap((path) => {
    context.requested.add(path);
    if (isPassedOver(path, context.files)) {
      context.passedOver.add(path);
      return [];
    }
    const text = seen.includes(path) ? undefined : context.files.includedText(path);
    return [text === undefined ? undefined : { path, text }];
  });
  return paths !== undefined && found.every((one) => one !== undefined) ? found : undefined;
}

/** Put the parts of a text, with its read includes, in `context`; `seen` stops a cycle. */
function spliceParts(written: string, context: SpliceContext, seen: readonly string[]): void {
  const { text, writtenOffset } = makeText(written);
  const origin = seen.at(-1) ?? "";
  const read = seen.length === 0 ? 0 : ++context.reads.count;
  const own = (start: number, end: number, partText = text.slice(start, end)): TextPart => ({
    ...{ text: partText, originStart: start, writtenOffset },
    ...{ origin, read },
  });
  let copiedUpTo = 0;
  for (const include of readMakeLines(text, { meter: context.meter }).includes) {
    addPart(context, own(copiedUpTo, include.start));
    copiedUpTo = include.start;
    const files = includedTexts(include, context, seen);
    context.unread.hasInclude ||= files === undefined;
    if (files === undefined) {
      continue;
    }
    const lineEnd = Math.min(include.end + 1, text.length);
    const directive = text.slice(include.start, lineEnd).replace(NOT_LINE_BREAK_RE, BLANK);
    addPart(context, own(include.start, lineEnd, directive));
    for (const file of files) {
      const ended = file.text.endsWith(LINE_BREAK) ? file.text : `${file.text}${LINE_BREAK}`;
      spliceParts(ended, context, [...seen, file.path]);
    }
    copiedUpTo = lineEnd;
  }
  addPart(context, own(copiedUpTo, text.length));
}

/** The offset in one read of a file of an offset of the joined text, or undefined. */
export type OffsetIn = (offset: number) => number | undefined;

/** One read of a file in the joined text: its number, and the offsets of the file's text. */
export interface SourceRead {
  /** The number of the read: 0 for the Makefile itself, one more for each include read. */
  readonly id: number;
  readonly offsetIn: OffsetIn;
}

/** A Makefile read with the files it includes: the joined text, and where each file's parts are. */
export interface MakefileSource extends MakefileText {
  /** The Makefile's own text in the joined text. */
  readonly own: SourceRead;
  /** Each read of the included file at a project path. */
  readonly readsOf: (path: string) => readonly SourceRead[];
  /** The number of the read whose text holds an offset of the joined text, or undefined. */
  readonly readAt: (offset: number) => number | undefined;
  /** The project paths that the include lines read name, whether the project has them or not. */
  readonly requestedPaths: ReadonlySet<string>;
  /** The folders whose entries a wildcard of a line needs, which the included files lack. */
  readonly requestedFolders: ReadonlySet<string>;
  /** Whether an include line names a file the tool does not read, or one it cannot know. */
  readonly hasUnreadInclude: boolean;
}

/** Where a part is in the joined text. */
interface Segment {
  readonly start: number;
  readonly end: number;
  readonly part: TextPart;
}

/** The last segment that starts at or before `at`, by binary search over the ordered segments. */
function segmentAt(ofRead: readonly Segment[], at: number, meter: WorkMeter): Segment | undefined {
  let low = 0;
  let high = ofRead.length;
  let steps = 1;
  for (; low < high; steps++) {
    const middle = (low + high) >>> 1;
    if ((ofRead[middle]?.start ?? 0) <= at) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  meter.add(steps);
  return ofRead[low - 1];
}

/** The segment that holds `at`, among segments in the order of the joined text, or undefined. */
function segmentHolding(
  segments: readonly Segment[],
  at: number,
  meter: WorkMeter,
): Segment | undefined {
  const found = segmentAt(segments, at, meter);
  return found === undefined || at >= found.end ? undefined : found;
}

/**
 * The offsets that the segments of one read give, in the text of the file it reads. The
 * segments are in the order of the joined text, so each offset is found by binary search.
 */
function sourceRead(id: number, ofRead: readonly Segment[], meter: WorkMeter): SourceRead {
  const offsetIn: OffsetIn = (at) => {
    const found = segmentHolding(ofRead, at, meter);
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
 * A Makefile at the project path `file` with the files it includes put in. Make looks for a
 * relative path in `folder`, where it runs: the Makefile's folder, for nested includes too.
 */
export function withIncludedFiles(
  text: string,
  file: string,
  files: IncludedFiles,
  folder = folderOf(file),
): MakefileSource {
  const meter = files.meter ?? NO_WORK_METER;
  const context: SpliceContext = {
    ...{ folder, files, reads: { count: 0 }, parts: [] },
    ...{ joined: { text: "", fileStarts: new Set() }, requested: new Set() },
    ...{ requestedFolders: new Set(), meter },
    ...{ unread: { hasInclude: false }, values: includeValues(meter), passedOver: new Set() },
  };
  spliceParts(text, context, []);
  const remade = remadeFiles(context);
  if (remade.size > 0) {
    const missingPaths = new Set([...files.missingPaths].filter((path) => !remade.has(path)));
    return withIncludedFiles(text, file, { ...files, missingPaths }, folder);
  }
  return sourceOf(context);
}

/**
 * The missing files an `-include` passed over that make may make (make-remade-files.ts), with
 * the rules of the whole text: make makes them after it has read the Makefile.
 */
function remadeFiles(context: SpliceContext): ReadonlySet<string> {
  const { passedOver, joined, folder, files, meter } = context;
  if (passedOver.size === 0) {
    return passedOver;
  }
  const { rules } = readMakeLines(joined.text, { fileStarts: joined.fileStarts, meter });
  const place = { folder, isListed: files.isListed };
  return new Set([...passedOver].filter((path) => mayBeMade(path, rules, place)));
}

/** The source that splicing built. */
function sourceOf(context: SpliceContext): MakefileSource {
  const { parts } = context;
  const segments: Segment[] = [];
  let offset = 0;
  for (const part of parts) {
    segments.push({ start: offset, end: offset + part.text.length, part });
    offset += part.text.length;
  }
  const byOrigin = segmentsByRead(segments);
  const readsOf = (origin: string) => [...(byOrigin.get(origin)?.entries() ?? [])];
  return {
    ...context.joined,
    own: sourceRead(
      0,
      readsOf("").flatMap(([, ofRead]) => ofRead),
      context.meter,
    ),
    readsOf: (path) => readsOf(path).map(([id, ofRead]) => sourceRead(id, ofRead, context.meter)),
    readAt: (offset) => segmentHolding(segments, offset, context.meter)?.part.read,
    requestedPaths: context.requested,
    requestedFolders: context.requestedFolders,
    hasUnreadInclude: context.unread.hasInclude,
  };
}
