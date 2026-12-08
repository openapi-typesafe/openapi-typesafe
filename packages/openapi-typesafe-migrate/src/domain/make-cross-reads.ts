import type { Finding, Locate } from "./argument-findings.js";
import type { CalledMakefiles } from "./make-calls.js";
import type { MakefileSource } from "./make-includes.js";
import type { ReadItems } from "./make-read-items.js";
import type { CommandContext } from "./make-scripts/command-reads.js";
import { appendedReads, commandReads } from "./make-scripts/command-reads.js";
import type { MakeText } from "./make-scripts/make-text.js";
import { makeScriptFindings } from "./make-variant-findings.js";
import type { WordRename } from "./migration-findings.js";
import type { EmbeddedRead } from "./shell-policy/embedded-findings.js";
import { heldPathFindings } from "./shell-policy/held-path-uses.js";
import type { ProgramFolders } from "./shell-policy/search-path.js";
import { freshFindings } from "./shell-policy/written-findings.js";
import type { ShellCommand } from "./shell-word-parts.js";
import type { TextEdit } from "./text-edits.js";
import { lineLocator } from "./text-lines.js";

/**
 * The findings of a joined Makefile whose edit is in another read than the command that gives
 * it: `$(GEN)` in the Makefile with `GEN = $(TOOL) a.yaml -it` in `local.mk` edits `local.mk`.
 * Such an edit belongs to the read it changes, so the report names a rename where it patches:
 * `byRead` gives them to the read of a listed file, and `unlisted` is a step for each line of a
 * file the project does not list, which the tool does not edit.
 */
export interface CrossReads {
  readonly byRead: ReadonlyMap<number, readonly Finding[]>;
  readonly unlisted: readonly Finding[];
}

/** What the reads of a joined Makefile are found with (makefile-reading.ts `JoinedMakefile`). */
export interface ReadSources {
  readonly source: MakefileSource;
  readonly itemsOf: (read: number) => ReadItems;
  readonly scriptsOf: (read: number) => readonly EmbeddedRead[];
  readonly recipeCommands: ReadonlySet<ShellCommand>;
  readonly make: MakeText;
  readonly context: CommandContext;
  /** The project's files a recipe's shell may run for the generator's name (search-path.ts). */
  readonly programs?: ProgramFolders | undefined;
}

/**
 * The findings of the commands, recipes and appended values that start in one read. A command
 * or an appended value (`GEN += openapi-typescript`) read on its own gives no step on a word
 * that a recipe renames: the recipe that make pastes the value into reads it as make runs it,
 * so the word keeps one outcome, never a rename and a step that says it was kept.
 */
export function readFindings(joined: ReadSources, read: number, locate: Locate): Finding[] {
  const own = joined.itemsOf(read);
  const commands = own.commands.filter((words) => !joined.recipeCommands.has(words));
  const { text } = joined.source;
  const { programs } = joined;
  const withPrograms = (reads: readonly EmbeddedRead[]) =>
    programs === undefined ? reads : reads.map((one) => ({ ...one, programs }));
  const decided = makeScriptFindings(text, withPrograms(joined.scriptsOf(read)), locate);
  const words = [
    ...commandReads(joined.make, commands, joined.context),
    ...appendedReads(joined.make, own.appended, joined.context),
  ];
  const alone = makeScriptFindings(text, withPrograms(words), locate);
  const edits = decided.filter(({ edit }) => edit !== undefined);
  const steps = alone.filter(({ edit }) => edit === undefined);
  const found = [
    ...decided,
    ...alone.filter(({ edit }) => edit !== undefined),
    ...freshFindings(edits, steps),
  ];
  return heldPathFindings(found, text);
}

/** Where an offset of the joined text is: the file of its read and the line there. */
function joinedLocator(source: MakefileSource, file: string, called: CalledMakefiles): Locate {
  const lines = new Map<string, (offset: number) => number>();
  return (offset) => {
    const origin = source.originAt(offset) ?? "";
    const path = origin === "" ? file : origin;
    const read = source.readAt(offset);
    const at = [source.own, ...source.readsOf(origin)].find(({ id }) => id === read);
    const text = called.includedText(path) ?? "";
    const lineOf = lines.get(path) ?? lineLocator(text);
    lines.set(path, lineOf);
    return `${path}:${lineOf(at?.offsetIn(offset) ?? 0)}`;
  };
}

/** The steps for the edits in files the project does not list: one per line, with its renames. */
function unlistedSteps(edits: readonly TextEdit[], text: string, locate: Locate): Finding[] {
  const byLocation = new Map<string, { offset: number; renames: WordRename[] }>();
  for (const edit of edits) {
    const location = locate(edit.start);
    const found = byLocation.get(location) ?? { offset: edit.start, renames: [] };
    const rename = { from: text.slice(edit.start, edit.end), to: edit.text };
    if (!found.renames.some(({ from, to }) => from === rename.from && to === rename.to)) {
      found.renames.push(rename);
    }
    byLocation.set(location, found);
  }
  return [...byLocation].map(([location, { offset, renames }]) => ({
    offset,
    manualStep: { kind: "unlisted-file-text", location, renames },
  }));
}

/** The findings of all reads whose edit is in another read (`CrossReads`). */
export function crossReads(joined: ReadSources, file: string, called: CalledMakefiles): CrossReads {
  const { source } = joined;
  const byRead = new Map<number, Finding[]>();
  const unlisted: TextEdit[] = [];
  if (source.readIds.length < 2) {
    return { byRead, unlisted: [] };
  }
  const locate = joinedLocator(source, file, called);
  for (const read of source.readIds) {
    for (const found of readFindings(joined, read, locate)) {
      const { edit } = found;
      const at = edit === undefined ? read : (source.readAt(edit.start) ?? read);
      const origin = edit === undefined ? "" : (source.originAt(edit.start) ?? "");
      // Any edit of an unlisted file is a step, whichever read's command gives it.
      if (edit !== undefined && origin !== "" && !called.isListed(origin)) {
        unlisted.push(edit);
      } else if (at !== read) {
        const forRead = byRead.get(at) ?? [];
        forRead.push(found);
        byRead.set(at, forRead);
      }
    }
  }
  return { byRead, unlisted: unlistedSteps(unlisted, source.text, locate) };
}
