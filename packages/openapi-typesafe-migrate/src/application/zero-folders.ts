import { folderOf } from "../domain/make-includes.js";

/**
 * The folders that `$0` may name in a script (source-paths.ts `SourceFolders`): `$0` is the
 * script that started the shell, so a script run directly names its own folder, and one that
 * other scripts source names theirs too, up their chains. A shell that a CI file starts has a
 * `$0` the tool does not know (a runner's file), so a script it sources gets no folder.
 */

/** What the plan knows of who sources each script. */
export interface SourcingChains {
  /** The scripts that may source a script. */
  readonly sourcersOf: (path: string) => ReadonlySet<string> | undefined;
  /** Whether a CI file sources the script. */
  readonly isCiSourced: (path: string) => boolean;
}

/** The folders `$0` may name in each script, read once per script. */
export function zeroFolders(chains: SourcingChains): (path: string) => readonly string[] {
  const known = new Map<string, readonly string[]>();
  return (path) => {
    const found = known.get(path) ?? walkChains(path, chains);
    known.set(path, found);
    return found;
  };
}

/** The folders of a script and all that source it; none where a CI file sources one of them. */
function walkChains(path: string, chains: SourcingChains): readonly string[] {
  const seen = new Set([path]);
  const pending = [path];
  const folders = new Set<string>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (chains.isCiSourced(next)) {
      return [];
    }
    folders.add(folderOf(next));
    for (const sourcer of chains.sourcersOf(next) ?? []) {
      if (!seen.has(sourcer)) {
        seen.add(sourcer);
        pending.push(sourcer);
      }
    }
  }
  return [...folders];
}
