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

/** The shell texts that name a file, by its last segment. */
export function shellsBySegment(shells: readonly ShellCalls[]): Map<string, ShellCalls[]> {
  const segments = new Map<string, ShellCalls[]>();
  for (const shell of shells) {
    for (const segment of shell.segments) {
      pushTo(segments, segment, shell);
    }
  }
  return segments;
}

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

/**
 * The calls of the sites of a runner (above). The runner calls of a text are read once, for every
 * script or recipe that the text runs: one text may run them all.
 */
export class SiteCalls<Site extends { readonly command: ProjectCommand }, Call> {
  private readonly reading: SiteReading<Site, Call>;
  private readonly known = new Map<string, ReadonlyMap<string, readonly Call[]>>();

  constructor(reading: SiteReading<Site, Call>) {
    this.reading = reading;
  }

  /** The runner calls of the texts of a file or of a manifest's script. */
  private callsIn({ path, script }: ProjectCommand, shells: readonly ShellCalls[]) {
    const file = keyOf(path, script === undefined ? [] : [script]);
    const calls = this.known.get(file) ?? callsByKey(shells, this.reading.read);
    this.known.set(file, calls);
    return calls;
  }

  /** The call of each site, in order. */
  callsOf(sites: readonly Site[]): Call[] {
    const used = new Map<string, number>();
    return sites.map((site) => {
      const { path, line, script, values } = site.command;
      const shells = this.reading.shellsOf(path, script);
      // A script is one place, however many lines its text has.
      const [shell] = script === undefined ? [] : shells;
      const key = keyOf(shell?.locate(0) ?? `${path}:${line}`, values);
      const index = used.get(key) ?? 0;
      used.set(key, index + 1);
      return this.callsIn(site.command, shells).get(key)?.[index] ?? this.reading.written(site);
    });
  }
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
