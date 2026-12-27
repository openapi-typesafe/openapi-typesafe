import { describe, expect, it } from "vitest";
import { enumeratedNames } from "../../../src/domain/shell-invocations/name-enumerations.js";
import { bridgedWord, sourceScript } from "../../../src/domain/shell-invocations/script-text.js";
import { lexShell } from "../../../src/domain/shell-lexer/shell-lexer.js";
import { parseShell } from "../../../src/domain/shell-parser/shell-parser.js";
import type { ShellCommand } from "../../../src/domain/shell-word-parts.js";

const NAMES = new Set(["GEN_CMD", "OTHER"]);
/** `${`, split so that it reads as shell text, not as a template left in a string. */
const OPEN = "$" + "{";

/** The words of the top simple commands of a text, as the data uses read them. */
function commandsOf(text: string): ShellCommand[] {
  const { tokens } = lexShell({ text });
  const { body } = parseShell(text, tokens, { end: text.length, hasNestedError: () => false });
  const script = sourceScript(text);
  return body.flatMap((list) =>
    list.pipelines.flatMap((pipeline) =>
      pipeline.commands.flatMap((command) =>
        command.kind === "simple" ? [command.words.map((word) => bridgedWord(script, word))] : [],
      ),
    ),
  );
}

/** The names of NAMES that a text lists, with every place not proven safe. */
const listedIn = (text: string): string[] =>
  [...enumeratedNames(text, commandsOf(text), NAMES, () => true)].sort();

describe("the variables that a list of names or a dump names", () => {
  it.for([
    [`for v in ${OPEN}!GEN_@}; do :; done`, ["GEN_CMD"]],
    [`echo ${OPEN}!G*}`, ["GEN_CMD"]],
    // A prefix that a longer prefix extends still names every name that starts with it.
    [`echo ${OPEN}!G@} ${OPEN}!GX@}`, ["GEN_CMD"]],
    ["compgen -v GEN", ["GEN_CMD"]],
    ['compgen -v "GEN_"', ["GEN_CMD"]],
    ["compgen -v", ["GEN_CMD", "OTHER"]],
    ['compgen -v "$p"', ["GEN_CMD", "OTHER"]],
    ["compgen -A variable O", ["OTHER"]],
    // An option with a value may hide the prefix (`-X O` is a filter), so it is any.
    ["compgen -vX O", ["GEN_CMD", "OTHER"]],
    ["compgen -v -P x OTHER", ["GEN_CMD", "OTHER"]],
    ["compgen -av -- OTHER", ["OTHER"]],
    ["compgen -A function G", []],
    ["compgen -A", []],
    ["compgen -c GEN", []],
    ["compgen -v X", []],
    ["set | sh", ["GEN_CMD", "OTHER"]],
    ["declare -p", ["GEN_CMD", "OTHER"]],
    ["env -u HOME", ["GEN_CMD", "OTHER"]],
    ["env -i A=1", ["GEN_CMD", "OTHER"]],
    ["\\set", ["GEN_CMD", "OTHER"]],
    ["command set", ["GEN_CMD", "OTHER"]],
    ["declare -px", ["GEN_CMD", "OTHER"]],
    ["set -e; set -o pipefail; set -- a b; export -n X; declare -p x", []],
    ["env NODE_ENV=production node -v; printenv HOME", []],
    ["python3 -m venv env", []],
    ["# then load env", []],
    ["case $1 in set) echo s;; esac", []],
    ["GEN_CMD=1 OTHER=2", []],
    ["echo GEN_CMD", []],
  ] as const)("finds that %j names %j", ([source, names]) => {
    expect(listedIn(source)).toEqual(names);
  });

  it("names nothing by a list in a place proven safe", () => {
    expect([...enumeratedNames(`echo ${OPEN}!GEN_@}`, [], NAMES, () => false)]).toEqual([]);
  });
});
