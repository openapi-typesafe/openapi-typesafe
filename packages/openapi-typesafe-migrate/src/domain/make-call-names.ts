import { calledCommandLineNames } from "./make-calls.js";
import { allLines } from "./make-file-lines.js";
import type { MakefileSource } from "./make-includes.js";
import { expansionLevels } from "./make-scripts/evaluated-text.js";
import { makefileCommands } from "./make-scripts/make-commands.js";

/** Text that can run make (`make`, `gmake`, `$(MAKE)`): a Makefile without it calls none. */
const MAKE_NAME_RE = /make/i;

/**
 * The names that the Makefiles make runs set on the command line of a sub-make, by the project
 * path of each Makefile a call reads. Each is read by its commands only, not its values, so a
 * Makefile's own callers never change what it says of the files it calls.
 */
export function commandLineNamesByFile(
  sources: Iterable<readonly [string, MakefileSource]>,
  isMakefile: (path: string) => boolean,
): Map<string, ReadonlySet<string>> {
  const found = new Map<string, Set<string>>();
  for (const [file, source] of sources) {
    if (!MAKE_NAME_RE.test(source.text)) {
      continue;
    }
    const { lines, expanded } = allLines(source);
    const commands = makefileCommands(source.text, lines, expansionLevels(expanded));
    for (const [path, names] of calledCommandLineNames(commands, source.text, file, isMakefile)) {
      found.set(path, new Set([...(found.get(path) ?? []), ...names]));
    }
  }
  return found;
}
