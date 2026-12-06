import { functionArguments, SHELL_FUNCTION } from "./make-expansions.js";
import { folderOf, type MakefileSource } from "./make-includes.js";
import type { MakeReading } from "./make-programs.js";
import { type CommandContext, shellCallReads } from "./make-scripts/command-reads.js";
import { expansionLevels, type MakeEvaluation } from "./make-scripts/evaluated-text.js";
import { includedNames } from "./make-scripts/included-config.js";
import { recipeReads } from "./make-scripts/makefile-scripts.js";
import type { ValuePaster } from "./make-scripts/pasted-values.js";
import { scriptsByRead } from "./make-scripts/recipe-places.js";
import { uncertainReads } from "./make-scripts/uncertain-scripts.js";
import type { EmbeddedRead } from "./shell-policy/embedded-findings.js";

/** What the scripts of a joined Makefile are read from. */
export interface ScriptSources {
  readonly reading: Pick<MakeReading, "lines"> & {
    readonly plain: string;
    readonly evaluation: MakeEvaluation;
  };
  readonly source: MakefileSource;
  /** The project path of the Makefile, whose folder its includes are written from. */
  readonly file: string;
}

/** The embedded scripts of a joined Makefile, and the references not pasted for their size. */
export interface ScriptReads {
  readonly recipes: ReturnType<typeof recipeReads>;
  readonly context: CommandContext;
  readonly byRead: {
    readonly scriptsOf: (read: number) => readonly EmbeddedRead[];
    readonly uncertainOf: (read: number) => readonly EmbeddedRead[];
  };
  readonly unpasted: readonly number[];
}

/**
 * The embedded scripts of a joined Makefile: its recipes, `$(shell)` calls and uncertain texts,
 * all pasted by one paster, so the bound of the paste (pasted-values.ts) is the file's.
 */
export function scriptReads(sources: ScriptSources, paster: ValuePaster): ScriptReads {
  const { reading, source, file } = sources;
  const included = includedNames(source.requestedPaths, folderOf(file));
  const files = { evaluation: reading.evaluation, included };
  const recipes = recipeReads(source.text, reading.lines, paster, files);
  const calls = functionArguments(reading.plain, SHELL_FUNCTION);
  const shells = shellCallReads(paster.make, calls, paster);
  const context = { words: paster.words, levels: expansionLevels(reading.evaluation.expanded) };
  const uncertain = uncertainReads(source.text, reading.lines.uncertain, paster, context.levels);
  const byRead = {
    scriptsOf: scriptsByRead([...recipes, ...shells], source.readAt),
    uncertainOf: scriptsByRead(uncertain, source.readAt),
  };
  return { recipes, context, byRead, unpasted: paster.unpasted };
}
