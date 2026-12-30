import { describe, expect, it } from "vitest";
import { withAssignedFlags } from "../../src/domain/call-graph/assigned-flags.js";
import { type LineTarget, textLineCalls } from "../../src/domain/call-graph/text-line-calls.js";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import { ownParameters } from "../../src/domain/shell-policy/positional-sets.js";

const SCRIPT: LineTarget = { kind: "segment", segment: "gen.sh" };
const FUNCTION: LineTarget = { kind: "name", name: "f" };
const READING = { path: "ci.yml", hasWordLists: true, isShown: false };

/** The location, written words and edge of each call of the target in `text`. */
function callsIn(text: string, target = SCRIPT, reading = READING) {
  return textLineCalls(text, target, reading).map(({ location, pieces, edge }) => ({
    location,
    words: pieces.flatMap((piece) => (piece.kind === "written" ? [piece.value] : [])),
    edge,
  }));
}

describe("textLineCalls", () => {
  it("textLineCalls reads a run of a script on a line with the words after it", () => {
    expect(callsIn("steps:\n  - run: bash gen.sh -it\n")).toEqual([
      { location: "ci.yml:2", words: ["-it"], edge: undefined },
    ]);
  });

  it("textLineCalls reads a run inside the quotes of a line that is no command", () => {
    expect(callsIn("local('bash gen.sh -it')\n")).toEqual([
      { location: "ci.yml:1", words: ["-it"], edge: undefined },
    ]);
  });

  it("textLineCalls gives an unread call for a run in the text of a comment", () => {
    expect(callsIn("# usage: ./gen.sh -it\n")).toEqual([
      { location: "ci.yml:1", words: [], edge: "unread-site" },
    ]);
  });

  it("textLineCalls gives an unread call beside a run where the line names the script again", () => {
    expect(callsIn("if (Get-Command -Name 'gen.sh') { bash gen.sh -it }\n")).toEqual([
      { location: "ci.yml:1", words: [], edge: undefined },
      { location: "ci.yml:1", words: [], edge: "unread-site" },
    ]);
  });

  it.each([
    "if (Test-Path 'gen.sh') { bash gen.sh }",
    'bash gen.sh; if ($LASTEXITCODE) { throw "gen.sh failed" }',
  ])("textLineCalls gives only the run of a line with no old flag: %s", (line) => {
    expect(callsIn(line).map(({ edge }) => edge)).toEqual([undefined]);
  });

  it("textLineCalls gives only the runs of a line that names the script in each of them", () => {
    expect(callsIn("bash gen.sh a.yaml && bash gen.sh -it\n")).toEqual([
      { location: "ci.yml:1", words: ["a.yaml"], edge: undefined },
      { location: "ci.yml:1", words: ["-it"], edge: undefined },
    ]);
  });

  it("textLineCalls gives an unread call for a script named in a list of words", () => {
    expect(callsIn('srcs = ["gen.sh"]\n')).toEqual([
      { location: "ci.yml:1", words: [], edge: "unread-site" },
    ]);
  });

  it("textLineCalls reads a manifest's list as data, not as a run it did not read", () => {
    const reading = { path: "package.json", hasWordLists: false, isShown: false };

    expect(callsIn('  "files": ["gen.sh"],\n', SCRIPT, reading)).toEqual([
      { location: "package.json:1", words: [], edge: undefined },
    ]);
  });

  it("textLineCalls gives an unread call for a script named inside a word", () => {
    expect(callsIn("x=$(cat <<<gen.sh)\n")).toEqual([
      { location: "ci.yml:1", words: [], edge: "unread-site" },
    ]);
  });

  it("textLineCalls skips the lines read as commands already", () => {
    const reading = { ...READING, readLines: new Set([1]) };

    expect(callsIn("bash gen.sh -it\n", SCRIPT, reading)).toEqual([]);
  });

  it("textLineCalls gives an open call where xargs appends words", () => {
    expect(callsIn("find . | xargs bash gen.sh\n")).toEqual([
      { location: "ci.yml:1", words: [], edge: "open-words" },
    ]);
  });

  it("textLineCalls gives no call for a line that names a function without running it", () => {
    expect(callsIn("# the f( helper\n", FUNCTION)).toEqual([]);
  });

  it("textLineCalls reads a call of a function by its name", () => {
    expect(callsIn("  - run: . ./lib.sh && f -it\n", FUNCTION)).toEqual([
      { location: "ci.yml:1", words: ["-it"], edge: undefined },
    ]);
  });

  it("textLineCalls does not take a longer name for the name", () => {
    expect(callsIn("bash regen.sh -it\nbash gen.sh.bak -it\n")).toEqual([]);
  });
});

describe("withAssignedFlags", () => {
  it("withAssignedFlags names the old flags an assignment in the file gives a variable word", () => {
    const text = "ARGS := -it\ngen:\n\tbash gen.sh $(ARGS)\n";
    const [call] = textLineCalls(text, SCRIPT, {
      path: "Makefile",
      hasWordLists: true,
      isShown: false,
    });

    expect(call === undefined ? undefined : withAssignedFlags(call, text).passed).toEqual({
      kind: "closed",
      items: ["-it"],
    });
  });

  it("withAssignedFlags leaves a call whose variables the file gives no old flag", () => {
    const text = "export ARGS=a.yaml\nbash gen.sh $ARGS\n";
    const [call] = textLineCalls(text, SCRIPT, READING);

    expect(call === undefined ? undefined : withAssignedFlags(call, text)).toBe(call);
  });
});

/** What the commands before the command `g` of `text` leave of its callers' words. */
function wordsOf(text: string) {
  const { invocations } = findInvocations(text);
  const use = invocations.find(({ words }) => words[0]?.value === "g");
  return use === undefined ? undefined : ownParameters(use, { invocations }).words;
}

describe("ownParameters", () => {
  it.each([
    ['f() { shift; g "$@"; }\n', { drops: [], words: 1 }],
    ['f() { shift 1; g "$@"; }\n', { drops: [], words: 1 }],
    ['f() { shift; shift; g "$@"; }\n', { drops: [], words: 2 }],
    ['f() { g "$@"; }\n', { drops: [], words: 0 }],
    ['f() { shift 0; g "$@"; }\n', { drops: [], words: 0 }],
    // What `shift 2` drops depends on the words left there, so the order of the shifts stays.
    ['f() { shift 2; g "$@"; }\n', { drops: [2], words: 0 }],
    ['f() { shift; shift 2; shift; g "$@"; }\n', { drops: [1, 2], words: 1 }],
    // Shifts after the use, or in another function, drop none of its words.
    ['f() { shift; g "$@"; shift; }\n', { drops: [], words: 1 }],
    ['h() { shift 3; }\nf() { shift; g "$@"; }\n', { drops: [], words: 1 }],
    ['f() { shift; a; shift 1; b; shift; g "$@"; }\n', { drops: [], words: 3 }],
  ])("ownParameters of %j drops %j", (text, shift) => {
    expect(wordsOf(text)).toEqual({ kind: "shifted", shift });
  });

  it.each([
    ['f() { [ -n "$1" ] && shift; g "$@"; }\n'],
    ['f() { shift "$n"; g "$@"; }\n'],
    // More shifts than the graph keeps apart.
    [`f() { ${"shift 2; ".repeat(20)}g "$@"; }\n`],
    ['f() { for x in a; do shift; done; g "$@"; }\n'],
  ])("ownParameters of %j is unsure", (text) => {
    expect(wordsOf(text)).toEqual({ kind: "unsure" });
  });

  it("ownParameters after a set that always runs is replaced", () => {
    expect(wordsOf('f() { set -- a; g "$@"; }\n')).toEqual({ kind: "replaced" });
  });
});
