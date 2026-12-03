import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The PATH of a bash oracle: a folder of programs, each a process of its own, so a case's
 * state (`set -e`, `npx=1`, a function, `exit`) never reaches the oracle's stubs. The shells
 * are the oracle's bash itself; the launchers report the program they would run on fd 3;
 * `sudo`, `env`, `timeout` and `chronic` run their command; text tools are the system's own,
 * found by absolute path. Nothing on PATH runs a real program of a case.
 */

/** A stub program: the body of a bash script, after its shebang. */
export type StubBodies = Readonly<Record<string, string>>;

/** The launchers and wrappers that every oracle has. */
const STUBS: StubBodies = {
  npx: 'printf "\\nRAN %s\\n" "$1" >&3',
  pnpm: '[ "$1" = exec ] && shift; printf "\\nRAN %s\\n" "$1" >&3',
  chronic: 'exec "$@"',
  sudo: [
    "while [ $# -gt 0 ]; do case $1 in -[ugCDhpUrtT]) shift 2;; --) shift; break;;",
    "  -*) shift;; *) break;; esac; done",
    'exec "$@"',
  ].join("\n"),
  // `env -i` keeps the oracle's PATH, as a real env finds programs on a default PATH.
  env: [
    "set=(); clear=",
    'while [ $# -gt 0 ]; do case $1 in -i|-) clear=1; shift;; -u) unset "$2"; shift 2;;',
    '  --) shift; break;; -*) shift;; *=*) set+=("$1"); shift;; *) break;; esac; done',
    `if [ -n "$clear" ]; then exec /usr/bin/env -i "PATH=$PATH" "\${set[@]}" "$@"; fi`,
    `for one in "\${set[@]}"; do export "$one"; done`,
    'exec "$@"',
  ].join("\n"),
  timeout: [
    "while [ $# -gt 0 ]; do case $1 in -[sk]) shift 2;; -*) shift;; *) break;; esac; done",
    'shift; exec "$@"',
  ].join("\n"),
};

/** The system's text tools that a case may pipe through, by the folders they may be in. */
const SYSTEM_TOOLS = ["cat", "tee", "xargs", "nice", "rev", "sed", "tr", "grep", "head"];
const MORE_TOOLS = ["base64", "xxd"];
const SYSTEM_FOLDERS = ["/bin", "/usr/bin"];

/** Writes one stub program. */
function writeStub(bin: string, name: string, bash: string, body: string): void {
  const path = join(bin, name);
  writeFileSync(path, `#!${bash}\n${body}\n`);
  chmodSync(path, 0o755);
}

/**
 * Writes the oracle's PATH folder in `folder`, with `extra` stubs of a caller, and gives its
 * path. A shell is the oracle's bash with no startup files.
 */
export function writeOracleBin(folder: string, bash: string, extra: StubBodies = {}): string {
  const bin = join(folder, ".oracle-bin");
  mkdirSync(bin);
  const shell = `exec ${bash} --norc --noprofile "$@"`;
  for (const [name, body] of Object.entries({ sh: shell, bash: shell, ...STUBS, ...extra })) {
    writeStub(bin, name, bash, body);
  }
  for (const tool of [...SYSTEM_TOOLS, ...MORE_TOOLS]) {
    const path = SYSTEM_FOLDERS.map((at) => join(at, tool)).find((at) => existsSync(at));
    if (path !== undefined) {
      symlinkSync(path, join(bin, tool));
    }
  }
  return bin;
}
