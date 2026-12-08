import { functionArguments, SHELL_FUNCTION } from "./make-expansions.js";
import { folderOf, type MakefileSource } from "./make-includes.js";
import type { MakeReading } from "./make-programs.js";
import { type CommandContext, shellCallReads } from "./make-scripts/command-reads.js";
import { expansionLevels, type MakeEvaluation } from "./make-scripts/evaluated-text.js";
import { includedNames } from "./make-scripts/included-config.js";
import { type MakeScriptRead, recipeReads } from "./make-scripts/makefile-scripts.js";
import type { UnpastedReference, ValuePaster } from "./make-scripts/paste-choices.js";
import { scriptsByRead } from "./make-scripts/recipe-places.js";
import { uncertainReads } from "./make-scripts/uncertain-scripts.js";
import type { EmbeddedRead } from "./shell-policy/embedded-findings.js";
import type { EmbeddedScript } from "./source/embedded-script.js";
import { sourceEnd, sourceOffset } from "./source/source-map.js";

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
  readonly unpasted: readonly UnpastedReference[];
}

/**
 * The reads of the shared pipelines of the values that recipes paste the stub of (value-nodes.ts),
 * each once, as the first recipe that pastes it reads its text.
 */
function sharedReads(recipes: readonly MakeScriptRead[]): MakeScriptRead[] {
  const seen = new Set<EmbeddedScript>();
  return recipes.flatMap((recipe) =>
    [recipe.read.script, ...(recipe.read.script.variants ?? [])]
      .flatMap((script) => script.shared ?? [])
      .filter((body) => !seen.has(body) && seen.add(body) !== undefined)
      .map((body) => ({
        ...recipe,
        read: { ...recipe.read, script: body },
        start: sourceOffset(body.map, 0),
        end: sourceEnd(body.map, body.text.length),
      })),
  );
}

/**
 * The embedded scripts of a joined Makefile: its recipes, `$(shell)` calls and uncertain texts,
 * all pasted by one paster, so each value is read once for the file (value-nodes.ts), and the
 * shared pipelines of the values that recipes paste, each read once on its own.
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
    scriptsOf: scriptsByRead([...recipes, ...sharedReads(recipes), ...shells], source.readAt),
    uncertainOf: scriptsByRead(uncertain, source.readAt),
  };
  return { recipes, context, byRead, unpasted: paster.unpasted };
}
