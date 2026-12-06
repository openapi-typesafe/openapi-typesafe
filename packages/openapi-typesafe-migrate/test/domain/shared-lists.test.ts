import { describe, expect, it } from "vitest";
import { sharedSpan, topLevelStubs } from "../../src/domain/make-scripts/shared-lists.js";

/** Parameter expansions, written apart so they read as no template. */
const PARAMETER = ["$", "{B:-c}"].join("");
const COMMAND_PARAMETER = ["$", "{b:-$(c)}"].join("");

/** The text of the shared span of a value, or undefined. */
function sharedText(text: string): string | undefined {
  const span = sharedSpan(text, []);
  return span === undefined ? undefined : text.slice(span.start, span.end);
}

describe("sharedSpan", () => {
  it.each([
    ["lists", "cd a ; echo b ; test -d c ; npx x", "echo b ; test -d c"],
    [
      "an and-or list",
      'test -d a || echo "m" >&2 && test -d b || npx x',
      'echo "m" >&2 && test -d b',
    ],
    ["a pipeline", "cd a && ls | sleep 1 && npx x", "ls | sleep 1"],
    ["a redirect to /dev/null", "cd a ; rm -f b 2>/dev/null ; npx x", "rm -f b 2>/dev/null"],
    [
      "npx with arguments",
      "cd a ; npx openapi-typescript b -it ; cd c",
      "npx openapi-typescript b -it",
    ],
    ["a parameter", `cd a ; echo ${PARAMETER} ; cd d`, `echo ${PARAMETER}`],
  ])("sharedSpan shares the middle pipelines of %s", (_, text, shared) => {
    expect(sharedText(text)).toBe(shared);
  });

  it.each([
    ["two pipelines", "cd a ; npx x"],
    ["a program not on the list", "cd a ; cp b c ; npx x"],
    ["a program with a path", "cd a ; /bin/echo b ; npx x"],
    ["a quoted program", "cd a ; 'echo' b ; npx x"],
    ["npx -c", "cd a ; npx -c 'b' ; npx x"],
    ["npx --call", "cd a ; npx --call=b ; npx x"],
    ["a command substitution", "cd a ; echo $(b) ; npx x"],
    ["a backquote", "cd a ; echo `b` ; npx x"],
    ["a command in a parameter", `cd a ; echo ${COMMAND_PARAMETER} ; npx x`],
    ["a command in quotes", 'cd a ; echo "$(b)" ; npx x'],
    ["a redirect to a file", "cd a ; echo b > c ; npx x"],
    ["a here-document", "cd a ; cat <<EOF\nb\nEOF\necho c ; npx x"],
    ["a function", "f() { :; } ; echo b ; npx x"],
    ["an alias", "alias echo=rm ; echo b ; npx x"],
    ["exec", "exec 3>a ; echo b ; npx x"],
    ["a group", "cd a ; { echo b; } ; npx x"],
    ["an unread command", "cd a ; echo b ; case"],
  ])("sharedSpan shares nothing of a value with %s", (_, text) => {
    expect(sharedText(text)).toBeUndefined();
  });
});

describe("topLevelStubs", () => {
  const stubsOf = (text: string): number[] => {
    const stubs = [...text.matchAll(/:/g)].map((match) => match.index);
    return [...topLevelStubs(text, [], stubs)];
  };

  it("topLevelStubs keeps a stub that is a pipeline of its own", () => {
    expect(stubsOf("cd a && : && npx x | tee b ; :")).toEqual([8, 29]);
  });

  it.each([
    ["in quotes", 'echo "cd a ; : ; npx x"'],
    ["in a group", "{ cd a ; : ; npx x; }"],
    ["in a subshell", "( cd a ; : ; npx x )"],
    ["an argument", "echo :"],
    ["in a pipe", "cd a ; : | cat"],
    ["with a redirect", "cd a ; : > b"],
    ["after a here-document", "cat <<EOF ; :\nb\nEOF"],
    ["after a function", "f() { cd; } ; :"],
  ])("topLevelStubs drops a stub %s", (_, text) => {
    expect(stubsOf(text)).toEqual([]);
  });

  it("topLevelStubs reads nothing without stubs", () => {
    expect([...topLevelStubs("cd a", [], [])]).toEqual([]);
  });
});
