/**
 * The shell builtins that change the state of the shell that runs them, and what each changes:
 * a property of the language, not of programs. The POSIX special built-ins (POSIX.1-2017, XCU
 * 2.14 "Special Built-In Utilities"), the regular POSIX built-ins that assign variables (XCU
 * `read`, `getopts`) or define aliases (`alias`, `unalias`), and the bash built-ins that do the
 * same (`source`, `declare`, `typeset`, `local`, `let`, `mapfile`, `readarray`, `shopt`,
 * `enable`). The POSIX regular built-in `hash` is here too: `hash -p /bin/echo npx` makes a
 * name run another program. Two POSIX special built-ins change nothing and are left out: `:`
 * and `times`.
 * `cd`, `pushd` and `popd` change only the working directory, which the reader does not follow
 * within a script (ADR-048), so they are left out too.
 */

/** What a builtin changes. */
export type StateChange =
  /** Variables, exported or not: a later `$name` reads otherwise. */
  | "variables"
  /** Which command a name runs: aliases, builtins turned on or off, shell options. */
  | "names"
  /** Code the shell runs that the text does not show: a sourced file, an eval, a trap. */
  | "code"
  /** Where later commands read and write: `exec` with redirections, or a new program. */
  | "descriptors"
  /** Whether later commands run at all: an exit, a return, a loop's break. */
  | "flow";

export const STATE_BUILTINS: ReadonlyMap<string, StateChange> = new Map<string, StateChange>([
  ["break", "flow"],
  ["continue", "flow"],
  ["return", "flow"],
  ["exit", "flow"],
  [".", "code"],
  ["source", "code"],
  ["eval", "code"],
  ["trap", "code"],
  ["exec", "descriptors"],
  ["export", "variables"],
  ["readonly", "variables"],
  ["unset", "variables"],
  ["set", "variables"],
  ["shift", "variables"],
  ["read", "variables"],
  ["getopts", "variables"],
  ["declare", "variables"],
  ["typeset", "variables"],
  ["local", "variables"],
  ["let", "variables"],
  ["mapfile", "variables"],
  ["readarray", "variables"],
  ["alias", "names"],
  ["unalias", "names"],
  ["shopt", "names"],
  ["enable", "names"],
  ["hash", "names"],
]);

/**
 * The changes that alter how a later command of the same shell reads, whatever it names: which
 * command a name runs, code the text does not show, and where output goes. A change of
 * variables alters only a command that expands them, and a change of flow only whether it runs.
 */
export const READING_CHANGES: ReadonlySet<StateChange> = new Set(["names", "code", "descriptors"]);
