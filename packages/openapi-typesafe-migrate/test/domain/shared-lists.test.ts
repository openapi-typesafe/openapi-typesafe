import { describe, expect, it } from "vitest";
import {
  heldStubs,
  sharedPipelines,
  type UseStub,
} from "../../src/domain/make-scripts/shared-lists.js";

/** Parameter expansions, written apart so they read as no template. */
const PARAMETER = ["$", "{B:-c}"].join("");
const VARIABLE = ["$", "G"].join("");

/** The text of the shared pipelines of a value, or undefined. */
function sharedText(text: string): string | undefined {
  const span = sharedPipelines(text, [])?.span;
  return span === undefined ? undefined : text.slice(span.start, span.end);
}

describe("sharedPipelines", () => {
  it.each([
    ["lists", "cd a ; echo b ; test -d c ; npx x", "echo b ; test -d c"],
    [
      "an and-or list",
      'test -d a || echo "m" >&2 && test -d b || npx x',
      'echo "m" >&2 && test -d b',
    ],
    ["a pipeline", "cd a && git status | cat && npx x", "git status | cat"],
    ["a redirect to /dev/null", "cd a ; rm -f b 2>/dev/null ; npx x", "rm -f b 2>/dev/null"],
    ["programs of any name", "cd a ; grep -q x f ; git status ; npx x", "grep -q x f ; git status"],
    ["a group", "cd a ; { echo b; } ; npx x", "{ echo b; }"],
    [
      "a condition",
      "cd a ; if test -f b; then echo c; fi ; npx x",
      "if test -f b; then echo c; fi",
    ],
    ["a cd", "cd a ; cd b ; npx x", "cd b"],
    ["a file it runs", "cd a ; sh gen.sh ; npx x", "sh gen.sh"],
    ["a program run by its path", "cd a ; /bin/echo b ; npx x", "/bin/echo b"],
    [
      "npx with arguments",
      "cd a ; npx openapi-typescript b -it ; cd c",
      "npx openapi-typescript b -it",
    ],
  ])("sharedPipelines shares the middle pipelines of %s", (_, text, shared) => {
    expect(sharedText(text)).toBe(shared);
  });

  it.each([
    ["two pipelines", "cd a ; npx x"],
    ["a variable", `G=x ; npx ${VARIABLE} a ; echo b`],
    ["a parameter", `cd a ; echo ${PARAMETER} ; cd d`],
    ["an assignment", "cd a ; B=1 ; npx x"],
    ["an assignment before a program", "cd a ; B=1 npx b ; npx x"],
    ["an export", "cd a ; export B=1 ; npx x"],
    ["a read", "cd a ; read b ; npx x"],
    ["printf -v", "cd a ; printf -v b c ; npx x"],
    ["a loop variable", "cd a ; for b in c; do echo d; done ; npx x"],
    ["a command substitution", "cd a ; echo $(b) ; npx x"],
    ["a backquote", "cd a ; echo `b` ; npx x"],
    ["a redirect to a file", "cd a ; echo b > c ; npx x"],
    ["a redirect from a file", "cd a ; grep x < c ; npx x"],
    ["a pipe into a program that may run it", "cd a ; ls | sleep 1 ; npx x"],
    ["a pipe into a shell", "cd a ; cat gen.sh | sh ; npx x"],
    ["a file tee writes", "cd a ; echo b | tee c ; npx x"],
    ["a here-document", "cd a ; cat <<EOF\nb\nEOF\necho c ; npx x"],
    ["a function", "f() { :; } ; echo b ; npx x"],
    ["an alias", "alias echo=rm ; echo b ; npx x"],
    ["an eval", "eval 'b' ; echo b ; npx x"],
    ["a source", ". ./env.sh ; echo b ; npx x"],
    ["exec", "exec 3>a ; echo b ; npx x"],
    ["exec through command", "cd a ; command exec 3>a ; npx x"],
    ["an exit", "cd a ; exit 0 ; npx x"],
    ["an unread command", "cd a ; echo b ; case"],
  ])("sharedPipelines shares nothing of a value with %s", (_, text) => {
    expect(sharedText(text)).toBeUndefined();
  });

  it("sharedPipelines names what the shared pipelines read and may write, as the reader reads", () => {
    const shared = sharedPipelines("cd a ; sh gen.sh ; cat b ; foo c d ; npx x", []);

    expect({
      names: [...(shared?.names ?? [])].sort(),
      writes: [...(shared?.writes ?? [])],
    }).toEqual({
      names: ["file:b", "file:c", "file:gen.sh", "function-error:sh", "function:sh"],
      writes: ["file:d"],
    });
  });

  it("sharedPipelines shares a program the reader takes to copy one file into another", () => {
    expect(sharedText("cd . ; cd cd . ; cd x")).toBe("cd cd .");
  });
});

describe("heldStubs", () => {
  const NAMES: ReadonlySet<string> = new Set(["file:f", "function:grep"]);
  const WRITES: ReadonlySet<string> = new Set(["file:out"]);
  const stubsOf = (text: string): number[] => {
    const stubs: UseStub[] = [...text.matchAll(/:/g)].map((match) => ({
      at: match.index,
      names: NAMES,
      writes: WRITES,
    }));
    return [...heldStubs(text, [], stubs)];
  };

  it("heldStubs keeps a stub that is a pipeline of its own", () => {
    expect(stubsOf("cd a && : && npx x | tee b ; :")).toEqual([8, 29]);
  });

  it.each([
    ["in double quotes", 'sh -c "cd a ; : ; npx x"', 14],
    ["in single quotes", "bash -ec 'cd a ; : ; npx x'", 17],
  ])("heldStubs keeps a stub in a sh -c line %s", (_, text, at) => {
    expect(stubsOf(text)).toEqual([at]);
  });

  it.each([
    ["in quotes of echo", 'echo "cd a ; : ; npx x"'],
    ["in a sh -c line piped on", 'sh -c "cd a ; : ; npx x" | sh'],
    ["in a sh -c line with a redirect", 'sh -c "cd a ; : ; npx x" > b'],
    ["in a sh -c line that expands", 'sh -c "cd $a ; : ; npx x"'],
    ["in a group", "{ cd a ; : ; npx x; }"],
    ["in a subshell", "( cd a ; : ; npx x )"],
    ["an argument", "echo :"],
    ["in a pipe", "cd a ; : | cat"],
    ["with a redirect", "cd a ; : > b"],
    ["after a here-document", "cat <<EOF ; :\nb\nEOF"],
    ["after a function", "f() { cd; } ; :"],
    ["after an alias", "alias grep=rm ; :"],
    ["after exec", "exec > out ; :"],
    ["after a write of a file it reads", "echo b > f ; :"],
    ["after a copy into a file it reads", "foo b f ; :"],
    ["before a run of a file it may write", ": ; sh out"],
    ["before a read of any file", ': ; cat "$in"'],
    ["after a write of any file", 'echo b > "$out" ; :'],
    ["after a function of a name it runs, in its sh -c line", "sh -c 'grep() { :; } ; :'"],
  ])("heldStubs drops a stub %s", (_, text) => {
    expect(stubsOf(text)).toEqual([]);
  });

  it("heldStubs keeps a stub after a write of a file it does not name", () => {
    expect(stubsOf("echo b > g ; :")).toEqual([13]);
  });

  it("heldStubs reads nothing without stubs", () => {
    expect([...heldStubs("cd a", [], [])]).toEqual([]);
  });
});
