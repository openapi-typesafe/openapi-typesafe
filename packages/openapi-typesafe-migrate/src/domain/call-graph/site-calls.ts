import { pushTo } from "../list-append.js";
import type { ProjectCommand } from "../project-commands.js";
import type { Invocation } from "../shell-invocations/found-invocations.js";
import { expandsWord } from "../shell-policy/caller-arguments.js";
import type { ArgPiece } from "./caller-slots.js";
import { mayHideFlag } from "./flag-places.js";
import type { GraphCall } from "./graph-calls.js";
import { manifestBody } from "./shell-bodies.js";
import type { ShellCalls } from "./shell-calls.js";

/**
 * The calls of the commands that run a script or a recipe through its runner (a package manager,
 * just). The project's command index finds the commands; where the shell front-end reads a
 * command's text, its call has the body it is written in and the words it takes from its own
 * callers, else its words as written.
 */

/** The shell calls of the texts of a file, or of a manifest's script; none where not read. */
export type ShellsOf = (path: string, script: string | undefined) => readonly ShellCalls[];

/** A runner's call that a shell text writes, and its command. */
export interface ShellSite<Call> {
  readonly invocation: Invocation;
  readonly call: Call;
}

/** How the calls of a runner are read (above). */
export interface SiteReading<Site, Call> {
  readonly shellsOf: ShellsOf;
  readonly read: (shell: ShellCalls) => readonly ShellSite<Call>[];
  readonly written: (site: Site) => Call;
}

const KEY_SEPARATOR = "\u0000";

/** The key of a command: its place, which is one for a whole script's text, and its words. */
const keyOf = (location: string, values: readonly string[]): string =>
  [location, ...values].join(KEY_SEPARATOR);

/** The runner calls of shell texts by place and words, in the order of the texts. */
function callsByKey<Call>(
  shells: readonly ShellCalls[],
  read: (shell: ShellCalls) => readonly ShellSite<Call>[],
): Map<string, Call[]> {
  const found = new Map<string, Call[]>();
  for (const shell of shells) {
    for (const { invocation, call } of read(shell)) {
      const { words } = invocation;
      const location = shell.locate(words[0]?.start ?? 0);
      pushTo(
        found,
        keyOf(
          location,
          words.map(({ value }) => value),
        ),
        call,
      );
    }
  }
  return found;
}

/** The call of each site, in order (above). */
export function siteCalls<Site extends { readonly command: ProjectCommand }, Call>(
  sites: readonly Site[],
  reading: SiteReading<Site, Call>,
): Call[] {
  const known = new Map<string, Map<string, Call[]>>();
  const used = new Map<string, number>();
  return sites.map((site) => {
    const { path, line, script, values } = site.command;
    const file = keyOf(path, script === undefined ? [] : [script]);
    const shells = reading.shellsOf(path, script);
    const calls = known.get(file) ?? callsByKey(shells, reading.read);
    known.set(file, calls);
    // A script is one place, however many lines its text has.
    const [shell] = script === undefined ? [] : shells;
    const key = keyOf(shell?.locate(0) ?? `${path}:${line}`, values);
    const index = used.get(key) ?? 0;
    used.set(key, index + 1);
    return calls.get(key)?.[index] ?? reading.written(site);
  });
}

/** The words of a call that no shell text gives, as written pieces. */
export const writtenPieces = (values: readonly string[]): ArgPiece[] =>
  values.map((value) => ({
    kind: "written",
    value,
    isOneField: !expandsWord(value),
    isFlagRuledOut: !mayHideFlag(value),
  }));

/** The call of a command that no shell text gives, with no words yet. */
export const commandCall = ({ path, line, script }: ProjectCommand): GraphCall => ({
  ...{ from: script === undefined ? undefined : manifestBody(path, script) },
  ...{ path, at: 0, location: `${path}:${line}` },
  pieces: [],
  isSure: false,
  isEditable: false,
});
