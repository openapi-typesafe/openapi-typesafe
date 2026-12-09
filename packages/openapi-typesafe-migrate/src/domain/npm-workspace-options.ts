/**
 * The workspaces an npm call names (ADR-048, twentieth review): `npm run gen -w p/a` runs the
 * script of that one package, so a call is resolved to it, not to every package of the
 * workspace that has the script.
 */

/** npm's options that name one workspace by its folder or name (`-w a`, `--workspace=a`). */
const NPM_ONE_WORKSPACE: ReadonlySet<string> = new Set(["-w", "--workspace"]);
const OPTION_VALUE = "=";
const END_OF_OPTIONS = "--";

/**
 * The workspaces an npm call names (`-w p/a -w b`, `--workspace=p/a`), before `--`; undefined
 * where it names none or runs them all (`--workspaces`).
 */
export function npmWorkspaceValues(words: readonly string[]): readonly string[] | undefined {
  const values: string[] = [];
  const end = words.includes(END_OF_OPTIONS) ? words.indexOf(END_OF_OPTIONS) : words.length;
  for (let at = 0; at < end; at += 1) {
    const [option = "", written] = (words[at] as string).split(OPTION_VALUE, 2);
    if (NPM_ONE_WORKSPACE.has(option)) {
      values.push(written ?? words[at + 1] ?? "");
    }
  }
  return values.length === 0 ? undefined : values;
}
