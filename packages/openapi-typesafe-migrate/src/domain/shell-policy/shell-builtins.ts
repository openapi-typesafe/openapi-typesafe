/**
 * Builtins that read no variable of their environment as a program would, and run none of their
 * words: they change the shell itself, or print, test and move through its state.
 */
export const SHELL_BUILTINS: ReadonlySet<string> = new Set([
  ...["cd", "export", "declare", "typeset", "local", "readonly", "unset", "set", "shift"],
  ...["exit", "return", "true", "false", "test", "[", "[[", "read", "wait", "pushd", "popd"],
  ...[":", "echo", "printf", "break", "continue", "trap", "umask", "ulimit", "hash", "type"],
  // `alias gen='npx …'` defines an alias, which the call graph reads: its `gen=` is no value
  // given to a program's environment (round 27, av-alias-flags).
  ...["alias", "unalias", "let", "shopt", "enable", "getopts"],
]);
