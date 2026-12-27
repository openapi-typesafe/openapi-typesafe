import { describe, expect, it } from "vitest";
import { readerEffects } from "../../src/domain/shell-invocations/script-effects.js";
import { lexShell } from "../../src/domain/shell-lexer/shell-lexer.js";
import { commandEffects } from "../../src/domain/shell-parser/command-effects.js";
import { parseShell } from "../../src/domain/shell-parser/shell-parser.js";
import { STATE_BUILTINS } from "../../src/domain/shell-parser/state-builtins.js";

/** The effects of the commands of a text, as `W` (writes), `R` (reads) and `S` (reshapes). */
function effectsOf(text: string): string {
  const { tokens } = lexShell({ text, holes: [] });
  const commands = parseShell(text, tokens).body.flatMap((list) =>
    list.pipelines.flatMap((pipeline) => [...pipeline.commands]),
  );
  const { isWriting, isReading, isReshaping } = commandEffects(text, commands);
  return [isWriting ? "W" : "", isReading ? "R" : "", isReshaping ? "S" : ""].join("");
}

const DOLLAR = "$";

describe("commandEffects", () => {
  it.each([
    ["a program", "grep -q x f", ""],
    ["a quoted argument", "echo 'a' \"b\" c\\ d", ""],
    ["a redirect to a descriptor or /dev/null", "echo a >&2 2>/dev/null 3>&-", ""],
    ["a here-string", "cat <<< a", ""],
    ["a cd", "cd a", ""],
    ["a no-op", ": a", ""],
    ["an assignment", "a=1", "W"],
    ["an array assignment", "a[1]+=2", "W"],
    ["an assignment before a program", "a=1 npx b", "W"],
    ["an export", "export a=1", "W"],
    ["printf -v", "printf -v a b", "W"],
    ["a variable", `echo ${DOLLAR}a`, "R"],
    ["arithmetic", `echo ${DOLLAR}((1 + 2))`, "R"],
    ["a command substitution", `echo ${DOLLAR}(a)`, "WR"],
    ["a backquote", "echo `a`", "WR"],
    ["a variable in quotes", `echo "${DOLLAR}a"`, "R"],
    ["a variable redirect target", `echo a > ${DOLLAR}f`, "WR"],
    ["a redirect to a file", "echo a > f", "W"],
    ["an append to a file", "echo a >> f", "W"],
    ["a redirect from a file", "cat < f", "R"],
    ["a here-document", "cat <<EOF\na\nEOF", "W"],
    ["an exit", "exit 1", "W"],
    ["an eval", "eval a", "WS"],
    ["a source", ". ./a.sh", "WS"],
    ["an alias", "alias a=b", "WS"],
    ["exec", "exec > f", "WS"],
    ["exec through command", "command -p exec ls", "WS"],
    ["eval through builtin", "builtin eval a", "WS"],
    ["a function", "f() { :; }", "WS"],
    ["a coproc", "coproc cat", "WS"],
    ["a loop variable", "for a in b c; do echo d; done", "W"],
    ["a loop over a variable", `for a in ${DOLLAR}b; do echo d; done`, "WR"],
    ["a case on a variable", `case ${DOLLAR}a in b) echo c;; esac`, "R"],
    ["a condition", "if test -f a; then echo b; elif true; then :; else echo c; fi", ""],
    ["a while loop", "while false; do echo a; done", ""],
    ["a hash of a name", "hash -p /bin/echo npx", "WS"],
    ["a group with a redirect", "{ echo a; } > f", "W"],
    ["a subshell with an assignment", "( a=1 )", "W"],
    ["unread text", "echo a; case", "WRS"],
  ])("commandEffects of %s", (_, text, effects) => {
    expect(effectsOf(text)).toBe(effects);
  });

  it("STATE_BUILTINS holds the POSIX special built-ins that change state", () => {
    const special = [".", "break", "continue", "eval", "exec", "exit", "export", "readonly"];
    const more = ["return", "set", "shift", "trap", "unset"];

    expect([...special, ...more].every((name) => STATE_BUILTINS.has(name))).toBe(true);
    expect([":", "times", "cd"].some((name) => STATE_BUILTINS.has(name))).toBe(false);
  });
});

describe("readerEffects", () => {
  it.each([
    ["a program", "grep -q x f", false],
    ["a pipe the reader follows", "git status | cat", false],
    ["output to the error", "echo a >&2", false],
    ["a write of a file", "echo a > f", true],
    ["a file tee writes", "echo a | tee f", true],
    ["a run of a file", "sh gen.sh", false],
    ["a possible copy of one file into another", "foo a b", false],
    ["a pipe into a shell", "cat gen.sh | sh", true],
    ["a function", "f() { :; }", true],
    ["exec", "exec > f", true],
  ])("readerEffects of %s", (_, text, isWriting) => {
    expect(readerEffects(text, []).isWriting).toBe(isWriting);
  });

  it("readerEffects names the keys written and the functions defined", () => {
    const effects = readerEffects("f() { :; } ; echo a > out.txt", []);

    expect({ keys: [...effects.writtenKeys], functions: [...effects.functions] }).toEqual({
      keys: ["file:out.txt", "function:f", "function-error:f"],
      functions: ["f"],
    });
  });
});
