import { describe, expect, it } from "vitest";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";
import { commandWrites } from "../../src/domain/shell-policy/command-writes.js";
import { eventContext } from "../../src/domain/shell-policy/variable-events.js";

/** A braced parameter expansion, written so that no template reads it. */
const braced = (body: string): string => ["$", "{", body, "}"].join("");

/** What the last command of a text writes, as names: `unknown`, or each kind's names. */
function lastWrites(text: string) {
  const { invocations } = findInvocations(text);
  // The values of assignments are read as held commands too: the last own command is wanted.
  const last = invocations.findLast(({ heldBy }) => (heldBy?.length ?? 0) === 0);
  if (last === undefined) {
    throw new Error(`no command in ${text}`);
  }
  const writes = commandWrites(last, eventContext(invocations).writes);
  if (writes.kind === "unknown") {
    return "unknown";
  }
  const { sets, isLocal, unsets, locals, ends, calls, isAnyFunctionCalled } = writes;
  const names = sets.map(({ name }) => name);
  return { sets: names, isLocal, unsets, locals, ends, calls, isAnyFunctionCalled };
}

/** The names a command writes in all, for the cases that check one kind only. */
function writtenNames(text: string): string[] | "unknown" {
  const writes = lastWrites(text);
  return writes === "unknown"
    ? writes
    : [...writes.sets, ...writes.unsets, ...writes.locals, ...writes.ends];
}

/** The functions the last command of a text may call, `any` of them, or `unknown`. */
function callsOf(text: string): readonly string[] | "any" | "unknown" {
  const writes = lastWrites(text);
  if (writes === "unknown") {
    return writes;
  }
  return writes.isAnyFunctionCalled ? "any" : writes.calls;
}

describe("commandWrites", () => {
  it("commandWrites of plain assignments gives their sets", () => {
    expect(lastWrites("a=1 b=2\n")).toEqual({
      sets: ["a", "b"],
      isLocal: false,
      unsets: [],
      locals: [],
      ends: [],
      calls: [],
      isAnyFunctionCalled: false,
    });
  });

  it("commandWrites of an element assignment ends its array", () => {
    expect(writtenNames("a[1]=x\n")).toEqual(["a"]);
  });

  it("commandWrites of an element with a computed subscript still ends its array", () => {
    expect(writtenNames("a[$i]=x\n")).toEqual(["a"]);
  });

  it("commandWrites of a read of a quoted element ends its array", () => {
    expect(writtenNames("read -r 'a[0]'\n")).toEqual(["a"]);
  });

  it("commandWrites of a read of a computed name is unknown", () => {
    expect(writtenNames('read -r "$n"\n')).toBe("unknown");
  });

  it("commandWrites of a default expansion in any word ends its name", () => {
    expect(writtenNames(`echo "${braced("v:=")}"\n`)).toEqual(["v"]);
  });

  it("commandWrites of a quoted declare operand ends its name", () => {
    expect(writtenNames("declare 'v=-it'\n")).toEqual(["v"]);
  });

  it("commandWrites of a declare operand with a computed name is unknown", () => {
    expect(writtenNames('declare "$n=x"\n')).toBe("unknown");
  });

  it("commandWrites of declare -f writes no variable", () => {
    expect(writtenNames("declare -f g\n")).toEqual([]);
  });

  it("commandWrites of local sets local values and declares bare names", () => {
    expect(lastWrites("g() { local v=1 w; }\n")).toEqual({
      sets: ["v"],
      isLocal: true,
      unsets: [],
      locals: ["w"],
      ends: [],
      calls: [],
      isAnyFunctionCalled: false,
    });
  });

  it("commandWrites of declare -g sets global values", () => {
    expect(lastWrites("declare -g v=1\n")).toMatchObject({ sets: ["v"], isLocal: false });
  });

  it("commandWrites of a name reference declaration ends both names", () => {
    expect(writtenNames("declare -n r=v\n")).toEqual(["r", "v"]);
  });

  it("commandWrites of unset empties names and ends the array of an element", () => {
    expect(lastWrites("unset v 'a[1]'\n")).toMatchObject({ unsets: ["v"], ends: ["a"] });
  });

  it("commandWrites of unset -n ends the names", () => {
    expect(lastWrites("unset -n r\n")).toMatchObject({ unsets: [], ends: ["r"] });
  });

  it("commandWrites of unset -f writes no variable", () => {
    expect(writtenNames("unset -f g\n")).toEqual([]);
  });

  it("commandWrites of a computed unset is unknown", () => {
    expect(writtenNames('unset "$n"\n')).toBe("unknown");
  });

  it("commandWrites of printf -v in both forms ends the name", () => {
    expect([writtenNames("printf -v v x\n"), writtenNames("printf -vw x\n")]).toEqual([
      ["v"],
      ["w"],
    ]);
  });

  it("commandWrites of let ends the names its arithmetic assigns", () => {
    expect(writtenNames("let 'i=1' j+=2\n")).toEqual(["i", "j"]);
  });

  it("commandWrites of getopts ends its name, OPTARG and OPTIND", () => {
    expect(writtenNames("getopts ab o\n")).toEqual(["o", "OPTARG", "OPTIND"]);
  });

  it("commandWrites of an eval of run text is unknown", () => {
    expect(writtenNames('eval "$x"\n')).toBe("unknown");
  });

  it("commandWrites of a source the caller does not read is unknown", () => {
    expect(writtenNames(". ./lib.sh\n")).toBe("unknown");
  });

  it("commandWrites of a builtin a function replaces is a call, with no writes of its own", () => {
    expect(writtenNames("read() { :; }\nread -r v\n")).toEqual([]);
  });

  it("commandWrites of a builtin after an open eval is unknown", () => {
    expect(writtenNames('eval "$x"\nexport v=1\n')).toBe("unknown");
  });

  it("commandWrites of a call of a function of the text keeps its leading assignments", () => {
    expect(writtenNames("g() { :; }\nv=1 g\n")).toEqual(["v"]);
  });

  it("commandWrites of leading assignments of an external program writes nothing", () => {
    expect(writtenNames("v=1 env\n")).toEqual([]);
  });

  it("commandWrites of leading assignments of a special builtin keeps them", () => {
    expect(writtenNames("v=1 :\n")).toEqual(["v"]);
  });

  it("commandWrites of a program the run names where no function exists writes nothing", () => {
    expect(writtenNames("$GEN a.yaml\n")).toEqual([]);
  });

  it("commandWrites of a program the run names beside functions may call any of them", () => {
    expect([
      callsOf("put() { v=1; }\nf=put\n$f\n"),
      callsOf('put() { v=1; }\nf="$x"\n$f\n'),
      callsOf("put() { v=1; }\nif x; then f=echo; fi\n$f\n"),
      callsOf("put() { v=1; }\nf=echo\ng() { $f; }\n"),
      callsOf("put() { v=1; }\nf=echo\nread f\n$f\n"),
      callsOf("put() { v=1; }\nf=echo\n$f$g\n"),
    ]).toEqual(["any", "any", "any", "any", "any", "any"]);
  });

  it("commandWrites of a program with a known external value beside a function calls none", () => {
    expect(callsOf("put() { v=1; }\nf=echo\n$f x\n")).toEqual([]);
  });

  it("commandWrites of a program whose value is a builtin that writes is unknown", () => {
    expect(writtenNames("f=read\n$f v\n")).toBe("unknown");
  });

  it("commandWrites of a program the run names after a source is unknown", () => {
    expect(writtenNames(". ./lib.sh\n$f\n")).toBe("unknown");
  });

  it("commandWrites tells a word's unknown write from one of what the command runs", () => {
    const words = findInvocations("echo $(( $n = 1 ))\n").invocations;
    const running = findInvocations('eval "$x"\n').invocations;
    const kindOf = (invocations: typeof words) => {
      const [first] = invocations;
      return first === undefined
        ? undefined
        : commandWrites(first, eventContext(invocations).writes);
    };

    expect([kindOf(words), kindOf(running)]).toEqual([
      { kind: "unknown", isInWords: true },
      { kind: "unknown", isInWords: false },
    ]);
  });

  it("commandWrites of an external program writes nothing", () => {
    expect(writtenNames("npx openapi-typescript a.yaml\n")).toEqual([]);
  });
});
