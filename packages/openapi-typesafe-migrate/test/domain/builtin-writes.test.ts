import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import { BUILTIN_WRITES } from "../../src/domain/shell-policy/builtin-writes.js";
import { commandWrites } from "../../src/domain/shell-policy/command-writes.js";
import { eventContext } from "../../src/domain/shell-policy/variable-events.js";
import { bash5For } from "../support/bash-oracle.js";

/** A braced parameter expansion, written so that no template reads it. */
const braced = (body: string): string => ["$", "{", body, "}"].join("");

/** What the last own command of a text writes: `unknown`, or its sets, ends and calls. */
function lastWrites(text: string) {
  const { invocations } = findInvocations(text);
  // A value read as a command (`v+= -it`) has a `heldBy` list, empty or not: not wanted here.
  const last = invocations.findLast(({ heldBy }) => heldBy === undefined);
  if (last === undefined) {
    throw new Error(`no command in ${text}`);
  }
  const writes = commandWrites(last, eventContext(invocations).writes);
  if (writes.kind === "unknown") {
    return "unknown";
  }
  const { sets, ends, unsets, calls } = writes;
  return { sets: sets.map(({ name }) => name), ends: [...ends, ...unsets], calls };
}

/** The names the last command writes, sets and ends together, or `unknown`. */
function namesOf(text: string): string[] | "unknown" {
  const writes = lastWrites(text);
  return writes === "unknown" ? writes : [...new Set([...writes.sets, ...writes.ends])];
}

describe("the builtin table", () => {
  it("BUILTIN_WRITES has an entry for every builtin of the oracle bash", (context) => {
    const bash = bash5For(context);
    const listed = spawnSync(bash, ["-c", "compgen -b"], { encoding: "utf8" }).stdout;
    const builtins = listed.split("\n").filter((name) => name !== "");

    const missing = builtins.filter((name) => !BUILTIN_WRITES.has(name));

    expect(builtins.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});

describe("builtinWrites", () => {
  it("builtinWrites of a quoted append operand ends the name before the plus", () => {
    expect([
      namesOf('declare "v+=-it"\n'),
      namesOf("export 'v+= -it'\n"),
      namesOf("readonly 'a[1]+=x'\n"),
    ]).toEqual([["v"], ["v"], ["a"]]);
  });

  it("builtinWrites of a mapfile callback that is a function calls it", () => {
    expect(lastWrites("put() { :; }\nmapfile -t -C put -c 1 lines\n")).toEqual({
      sets: [],
      ends: ["lines"],
      calls: ["put"],
    });
  });

  it("builtinWrites of a mapfile callback that is code, glued or not, is unknown", () => {
    expect([
      namesOf("readarray -C 'v=1; :' lines\n"),
      namesOf("mapfile -tCput lines\n"),
      namesOf("mapfile -t lines\n"),
    ]).toEqual(["unknown", "unknown", ["lines"]]);
  });

  it("builtinWrites of compgen ends the array of -V and is unknown where it runs code", () => {
    expect([
      namesOf("compgen -V words -W 'a b'\n"),
      namesOf("compgen -F complete_it x\n"),
      namesOf("compgen -C 'v=1' x\n"),
    ]).toEqual([["words"], "unknown", "unknown"]);
  });

  it("builtinWrites of fc and jobs -x is unknown, of fc -l and jobs nothing", () => {
    expect([
      namesOf("fc -s\n"),
      namesOf("fc -l\n"),
      namesOf("jobs -x v=1\n"),
      namesOf("jobs\n"),
    ]).toEqual(["unknown", [], "unknown", []]);
  });

  it("builtinWrites of cd and pushd ends the folder names", () => {
    expect([namesOf("cd /\n"), namesOf("pushd /\n")]).toEqual([
      ["PWD", "OLDPWD"],
      ["PWD", "OLDPWD", "DIRSTACK"],
    ]);
  });

  it("builtinWrites of a builtin that writes nothing gives nothing", () => {
    expect([namesOf("echo -it\n"), namesOf("shopt -s extglob\n"), namesOf("type v\n")]).toEqual([
      [],
      [],
      [],
    ]);
  });
});

describe("attributed writes", () => {
  it("a write through a reference whose target the run computes is unknown", () => {
    expect([
      namesOf("f() { local -n r=$1; r=x; }\n"),
      namesOf('f() { declare -n r="$1"; r[0]=x; }\n'),
      namesOf("declare -n r\nread -r r\n"),
      namesOf("declare -n r=$t\nunset r\n"),
    ]).toEqual(["unknown", "unknown", "unknown", "unknown"]);
  });

  it("a write through a reference to a known name ends the name and its target", () => {
    expect([namesOf("declare -n r=v\nr=x\n"), namesOf("declare -n r=v\nread -r r\n")]).toEqual([
      ["r", "v"],
      ["r", "v"],
    ]);
  });

  it("a reference declaration itself is no write through it", () => {
    expect(namesOf("local -n r=$1\n")).toEqual(["r"]);
  });

  it("a set of a cased name gives no value, before the attribute too", () => {
    expect([
      lastWrites("declare -l v\nv=-IT\n"),
      lastWrites("v=-IT\ndeclare -u v\n"),
      lastWrites("typeset -c v=x\n"),
    ]).toEqual([
      { sets: [], ends: ["v"], calls: [] },
      { sets: [], ends: [], calls: [] },
      { sets: [], ends: ["v"], calls: [] },
    ]);
  });

  it("a set of an integer name is arithmetic: unknown unless a plain number", () => {
    expect([
      namesOf("declare -i n\nn='v=1'\n"),
      namesOf('declare -i n\nn="$1"\n'),
      namesOf("declare -i n\nn=5\n"),
    ]).toEqual(["unknown", "unknown", ["n"]]);
  });

  it("an attribute of a computed name changes the sets of any name", () => {
    expect(lastWrites('declare -l "$n"\nv=-IT\n')).toEqual({ sets: [], ends: ["v"], calls: [] });
  });

  it("an attribute removal or a plain declare changes no set", () => {
    expect(lastWrites("declare -x v\nv=-it\n")).toEqual({ sets: ["v"], ends: [], calls: [] });
  });
});

describe("current shell substitutions", () => {
  it("a function or value substitution in a word may write any name", () => {
    expect([namesOf(`echo "${braced(" v=1; ")}"\n`), namesOf(`w=${braced("| v=1; ")}\n`)]).toEqual([
      "unknown",
      "unknown",
    ]);
  });

  it("a plain braced expansion writes nothing", () => {
    expect(namesOf(`echo "${braced("v")}"\n`)).toEqual([]);
  });
});

describe("select loops", () => {
  it("findInvocations of select gives its name and REPLY, a line of input", () => {
    const { loopVariables } = findInvocations("select x in a b; do break; done\n");

    expect(loopVariables.map(({ name, isInput }) => [name, isInput === true])).toEqual([
      ["x", false],
      ["REPLY", true],
    ]);
  });
});
