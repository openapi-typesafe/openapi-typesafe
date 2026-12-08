import { usesName } from "../domain/shell-policy/unrun-values.js";

/**
 * Whether a shell the tool reads uses a name that a sourced script sets (it expands it, or
 * exports all it sets): a script that sources it, up the chain of sources, or a CI file whose
 * commands source one of them. A file whose text the plan did not read uses none: the value's
 * rename becomes a step there (domain/shell-policy/unrun-values.ts), which is safe.
 */
export type SourcerExpansions = (path: string, name: string) => boolean;

/** The files that source each file, by script or by CI command. */
export interface Sourcers {
  readonly scripts: ReadonlyMap<string, ReadonlySet<string>>;
  readonly ciFiles: ReadonlyMap<string, readonly string[]>;
}

/** The expansions of the names of sourced scripts in the files that source them. */
export function sourcerExpansions(
  sourcers: Sourcers,
  texts: ReadonlyMap<string, string>,
): SourcerExpansions {
  const chains = new Map<string, readonly string[]>();
  const chainOf = (path: string): readonly string[] => {
    const known = chains.get(path);
    if (known !== undefined) {
      return known;
    }
    const seen = new Set<string>([path]);
    const queue = [path];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      const direct = [...(sourcers.scripts.get(next) ?? []), ...(sourcers.ciFiles.get(next) ?? [])];
      for (const file of direct.filter((one) => !seen.has(one))) {
        seen.add(file);
        queue.push(file);
      }
    }
    seen.delete(path);
    chains.set(path, [...seen]);
    return chains.get(path) ?? [];
  };
  return (path, name) => chainOf(path).some((file) => usesName(name, texts.get(file) ?? ""));
}
