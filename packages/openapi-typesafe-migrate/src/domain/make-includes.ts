import { answerOf, type Search } from "./explicit-stack.js";
import type { MakefileText } from "./make-file-lines.js";
import { type IncludeCycle, includeCycle } from "./make-include-cycles.js";
import { type GroupFile, isGroupOrderFree } from "./make-include-order.js";
import { type IncludeValues, includeValues } from "./make-include-values.js";
import { includedProjectPaths } from "./make-include-words.js";
import { makeText } from "./make-line-ends.js";
import { type MakeInclude, readMakeLines } from "./make-lines.js";
import { mayBeMade } from "./make-remade-files.js";
import { type SourceRead, sourceReads, type TextPart } from "./make-source-reads.js";
import type { FolderEntriesAt } from "./make-wildcards.js";

/**
 * The files that a Makefile includes (`include tools.mk`, `-include`, `sinclude`). Make reads an
 * included file in place of the directive, so its assignments come between those before and
 * after it. The tool reads a Makefile with the text of each file it includes put after the
 * directive, also of the files those include, as one text; the parts of the Makefile itself
 * keep their offsets through `ownOffset`, and each read of an included file through `readsOf`,
 * so that file is migrated with the values of the Makefile that includes it. The files of a line
 * are found as make finds them (make-include-words.ts): its references expanded with the values
 * of the text before it, its wildcards matched against the folders on disk; files whose order
 * depends on make's locale and can change what it reads leave the line unread
 * (make-include-order.ts). A line with a word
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
}

const SEPARATOR = "/";
const LINE_BREAK = "\n";
const NOT_LINE_BREAK_RE = /[^\n]/g;
const BLANK = " ";

/** The folder of a project path, `""` for the project folder. */
export const folderOf = (path: string): string =>
  path.split(SEPARATOR).slice(0, -1).join(SEPARATOR);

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
  /** The included files being read, nested: one of them included again is a cycle, not read. */
  readonly open: Set<string>;
  /** The include cycles that make follows (make-include-cycles.ts). */
  readonly cycles: IncludeCycle[];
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
function includedTexts(include: MakeInclude, context: SpliceContext) {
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
  const found = (paths?.paths ?? []).flatMap((path) => {
    context.requested.add(path);
    if (isPassedOver(path, context.files)) {
      context.passedOver.add(path);
      return [];
    }
    if (context.open.has(path)) {
      const textOf = (file: string) => context.files.includedText(file);
      context.cycles.push(includeCycle(context.open, path, textOf, context.joined.text.length));
      return [undefined];
    }
    const text = context.files.includedText(path);
    return [text === undefined ? undefined : { path, text }];
  });
  if (paths === undefined || found.some((one) => one === undefined)) {
    return undefined;
  }
  const read = found as GroupFile[];
  const isOrderFree = paths.unordered.every((group) => {
    const inGroup = new Set(group);
    return isGroupOrderFree(read.filter((file) => inGroup.has(file.path)));
  });
  return isOrderFree ? read : undefined;
}

/**
 * Put the parts of the text of `origin` (`""`: the Makefile) and its includes in `context`: a
 * search on the explicit stack, since a chain of includes is as deep as the input.
 */
function* spliceParts(written: string, context: SpliceContext, origin: string): Search<void> {
  const { text, writtenOffset } = makeText(written);
  const read = origin === "" ? 0 : ++context.reads.count;
  const own = (start: number, end: number, partText = text.slice(start, end)): TextPart => ({
    ...{ text: partText, originStart: start, writtenOffset },
    ...{ origin, read },
  });
  let copiedUpTo = 0;
  for (const include of readMakeLines(text).includes) {
    addPart(context, own(copiedUpTo, include.start));
    copiedUpTo = include.start;
    const files = includedTexts(include, context);
    context.unread.hasInclude ||= files === undefined;
    if (files === undefined) {
      continue;
    }
    const lineEnd = Math.min(include.end + 1, text.length);
    const directive = text.slice(include.start, lineEnd).replace(NOT_LINE_BREAK_RE, BLANK);
    addPart(context, own(include.start, lineEnd, directive));
    for (const file of files) {
      const ended = file.text.endsWith(LINE_BREAK) ? file.text : `${file.text}${LINE_BREAK}`;
      context.open.add(file.path);
      yield spliceParts(ended, context, file.path);
      context.open.delete(file.path);
    }
    copiedUpTo = lineEnd;
  }
  addPart(context, own(copiedUpTo, text.length));
}

/** A Makefile read with the files it includes: the joined text, and where each file's parts are. */
export interface MakefileSource extends MakefileText {
  /** The Makefile's own text in the joined text. */
  readonly own: SourceRead;
  /** Each read of the included file at a project path. */
  readonly readsOf: (path: string) => readonly SourceRead[];
  /** The number of the read whose text holds an offset of the joined text, or undefined. */
  readonly readAt: (offset: number) => number | undefined;
  /** The project path of the file whose text holds an offset: "" for the Makefile itself. */
  readonly originAt: (offset: number) => string | undefined;
  /** The numbers of all reads, the Makefile's own (0) first. */
  readonly readIds: readonly number[];
  /** The project paths that the include lines read name, whether the project has them or not. */
  readonly requestedPaths: ReadonlySet<string>;
  /** The folders whose entries a wildcard of a line needs, which the included files lack. */
  readonly requestedFolders: ReadonlySet<string>;
  /** Whether an include line names a file the tool does not read, or one it cannot know. */
  readonly hasUnreadInclude: boolean;
  /** The include cycles that make follows: their variables are uncertain. */
  readonly cycles: readonly IncludeCycle[];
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
  const context: SpliceContext = {
    ...{ folder, files, reads: { count: 0 }, parts: [] },
    ...{ joined: { text: "", fileStarts: new Set() }, requested: new Set() },
    requestedFolders: new Set(),
    ...{ unread: { hasInclude: false }, values: includeValues(), passedOver: new Set() },
    open: new Set(),
    cycles: [],
  };
  answerOf(spliceParts(text, context, ""));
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
function remadeFiles({ passedOver, joined, folder, files }: SpliceContext): ReadonlySet<string> {
  if (passedOver.size === 0) {
    return passedOver;
  }
  const { rules } = readMakeLines(joined.text, { fileStarts: joined.fileStarts });
  const place = { folder, isListed: files.isListed };
  return new Set([...passedOver].filter((path) => mayBeMade(path, rules, place)));
}

/** The source that splicing built. */
function sourceOf(context: SpliceContext): MakefileSource {
  return {
    ...context.joined,
    ...sourceReads(context.parts),
    requestedPaths: context.requested,
    requestedFolders: context.requestedFolders,
    hasUnreadInclude: context.unread.hasInclude,
    cycles: context.cycles,
  };
}
