import { namesOriginalPackage } from "../domain/package-names.js";

/**
 * The files that source, up their chains of sources, a file that names an old package (ADR-048,
 * sixteenth and seventeenth reviews): a script, or a CI file whose step sources it (`. ./lib.sh`
 * then `$CMD a.yaml -it`). They are read whatever they name, since the program the sourced file
 * sets runs at their uses. One walk up from the naming files, each file once.
 */
export function namingSourcersOf(
  sourcers: ReadonlyMap<string, ReadonlySet<string>>,
  ciFiles: ReadonlyMap<string, readonly string[]>,
  texts: ReadonlyMap<string, string>,
): ReadonlySet<string> {
  const found = new Set<string>();
  const sourced = new Set([...sourcers.keys(), ...ciFiles.keys()]);
  const named = [...sourced].filter((path) => namesOriginalPackage(texts.get(path) ?? ""));
  for (let path = named.pop(); path !== undefined; path = named.pop()) {
    for (const ciFile of ciFiles.get(path) ?? []) {
      found.add(ciFile);
    }
    for (const sourcer of sourcers.get(path) ?? []) {
      if (!found.has(sourcer)) {
        found.add(sourcer);
        named.push(sourcer);
      }
    }
  }
  return found;
}
