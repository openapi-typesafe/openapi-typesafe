/**
 * `--exclude-deprecated` with a schema whose properties are all deprecated: its type has none of
 * them (`Record<string, never>`), but a schema that extends it by `allOf` and lists them in
 * `required` still asked for them in the golden output, as keys of `WithRequired`. That compiles
 * only next to an index signature, which takes any key. The candidate requires no excluded key.
 */

/** A component typed without any property: its name, as the text writes it. */
const EMPTY_COMPONENT = /^ {8}(?:readonly )?("(?:[^"\\]|\\.)*"|[\w$]+): Record<string, never>;$/gm;
const REQUIRED_COMPONENT =
  /WithRequired<(components\["schemas"\]\[("(?:[^"\\]|\\.)*")\]), "(?:[^"\\]|\\.)*"(?: \| "(?:[^"\\]|\\.)*")*>/g;

/** The text without `WithRequired` around each component that has no property to require. */
export function withoutExcludedRequiredKeys(text: string): string {
  const names = [...text.matchAll(EMPTY_COMPONENT)].map(([, name = ""]) =>
    name.startsWith('"') ? name : JSON.stringify(name),
  );
  const empty = new Set(names);
  return empty.size === 0
    ? text
    : text.replace(REQUIRED_COMPONENT, (match: string, reference: string, name: string) =>
        empty.has(name) ? reference : match,
      );
}
