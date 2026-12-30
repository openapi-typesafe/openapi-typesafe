import { describe, expect, it } from "vitest";
import type { ArgPiece } from "../../src/domain/call-graph/caller-slots.js";
import {
  type ManifestScript,
  ScriptRuns,
  scriptEntry,
  scriptTextCalls,
} from "../../src/domain/call-graph/manifest-calls.js";
import { ShellCalls } from "../../src/domain/call-graph/shell-calls.js";
import type { ScriptCallSite } from "../../src/domain/package-script-sites.js";
import { findInvocations } from "../../src/domain/shell-invocations/invocation-finder.js";

/**
 * The manifest front-end of the call graph (docs/architecture/migrate-call-graph.md, "Stage 2 as
 * designed"): the pieces each package manager passes to a script, and the calls of a script's
 * own text, which gets the words a manager appends at its last command.
 */

const CI = "ci.sh";
const WORKFLOW = ".github/workflows/a.yml";

/** The calls of a shell file at `CI`. */
const shellOf = (text: string): ShellCalls =>
  new ShellCalls(findInvocations(text), { path: CI, locate: () => `${CI}:1`, isEditable: false });

/** A site that runs the script `gen` from the command `values` of `path`. */
function site(path: string, values: readonly string[], passed: readonly string[]): ScriptCallSite {
  const command = { path, line: 1, location: `${path}:1`, folder: "", values, isLast: true };
  return {
    manifest: "package.json",
    name: "gen",
    command,
    passed,
    appendedBy: undefined,
    isSure: true,
  };
}

/** The pieces of the one call of `values` in the shell text `text`. */
function piecesIn(text: string, values: readonly string[], passed: readonly string[]) {
  const shell = shellOf(text);
  const [call] = new ScriptRuns(() => [shell]).callsOf([site(CI, values, passed)]);
  return call;
}

/** A piece's kind and value or slot, and whether it gives one field. */
const shape = (piece: ArgPiece) =>
  piece.kind === "written"
    ? { value: piece.value, isOneField: piece.isOneField }
    : { slot: piece.slot, isOneField: piece.isOneField };

const script = (text: string): ManifestScript => ({
  manifest: "package.json",
  name: "ci",
  text,
  line: 6,
});

describe("ScriptRuns", () => {
  it("callsOf npm in a function forwards the function's word after `--`", () => {
    const call = piecesIn('f() { npm run gen -- "$1"; }\n', ["npm", "run", "gen", "--", "$1"], []);

    expect(call?.pieces.map(shape)).toEqual([
      { slot: { kind: "at", position: 1 }, isOneField: true },
    ]);
  });

  it("callsOf npm with an expansion before `--` may read it as its own option", () => {
    const call = piecesIn('f() { npm run gen "$1"; }\n', ["npm", "run", "gen", "$1"], []);

    expect(call?.pieces.map(shape)).toEqual([
      { slot: { kind: "at", position: 1 }, isOneField: false },
    ]);
  });

  it("callsOf pnpm passes `--` on as one word", () => {
    const call = piecesIn("pnpm gen -- -it\n", ["pnpm", "gen", "--", "-it"], []);

    expect(call?.pieces.map(shape)).toEqual([
      { value: "--", isOneField: true },
      { value: "-it", isOneField: true },
    ]);
  });

  it("callsOf yarn and bun drop `--` in some versions, so it gives no proven field", () => {
    const yarn = piecesIn("yarn gen -- -it\n", ["yarn", "gen", "--", "-it"], []);

    expect(yarn?.pieces.map(shape)[0]).toEqual({ value: "--", isOneField: false });
  });

  it("callsOf bun gives `--` no proven field", () => {
    const bun = piecesIn("bun run gen -- -it\n", ["bun", "run", "gen", "--", "-it"], []);

    expect(bun?.pieces.map(shape)[0]).toEqual({ value: "--", isOneField: false });
  });

  it("callsOf a call fed by xargs is open to the words of its input", () => {
    const call = piecesIn("xargs npm run gen --\n", ["xargs", "npm", "run", "gen", "--"], []);

    expect(call?.edge).toBe("open-words");
  });

  it("callsOf a call no shell text gives is its passed words, open for an expansion", () => {
    const values = ["npm", "run", "gen", "--", "-it", "$X"];
    const [call] = new ScriptRuns(() => []).callsOf([site(WORKFLOW, values, ["-it", "$X"])]);

    expect(call?.pieces.map(shape)).toEqual([
      { value: "-it", isOneField: true },
      { value: "$X", isOneField: false },
    ]);
    expect(call?.edge).toBeUndefined();
  });

  it("callsOf a word whose literal start is no flag rules an old flag out", () => {
    const values = ["npm", "run", "gen", "--", "out/$X"];
    const [call] = new ScriptRuns(() => []).callsOf([site(WORKFLOW, values, ["out/$X"])]);

    expect(call?.pieces).toEqual([
      {
        ...{ kind: "written", value: "out/$X", isOneField: false },
        hidden: { whole: "none", split: "none" },
      },
    ]);
  });
});

describe("scriptTextCalls", () => {
  it("scriptTextCalls the last command of a script gets the appended words", () => {
    const [call] = scriptTextCalls(script("bash gen.sh")).callsOfSegment("gen.sh");

    expect(call?.pieces.map(shape)).toEqual([
      { slot: { kind: "from", position: 1 }, isOneField: false },
    ]);
    expect(call?.location).toBe("package.json:6");
  });

  it("scriptTextCalls a parameter of the script's own frame gives an empty word", () => {
    const [call] = scriptTextCalls(script('bash gen.sh "$1" $2 && echo')).callsOfSegment("gen.sh");

    expect(call?.pieces.map(shape)).toEqual([{ value: "", isOneField: true }]);
  });

  it("scriptTextCalls npm passes appended words on by its rule, or all after its `--`", () => {
    const closed = scriptTextCalls(script("npm run gen"));
    const open = scriptTextCalls(script("npm run gen --"));
    const [own] = closed.commands;
    const [ended] = open.commands;

    const ownCall = own && closed.callOfWords({ invocation: own, at: 0, indexes: [] });
    const endedCall = ended && open.callOfWords({ invocation: ended, at: 0, indexes: [] });

    expect(ownCall?.pieces.map(shape)).toEqual([
      { slot: { kind: "from", position: 1, through: ["npm"] }, isOneField: false },
    ]);
    expect(endedCall?.pieces.map(shape)).toEqual([
      { slot: { kind: "from", position: 1 }, isOneField: false },
    ]);
  });
});

describe("scriptEntry", () => {
  it("scriptEntry a script whose last command ends its options takes words of a run by hand", () => {
    expect(scriptEntry("openapi-typescript a.yaml --")).toBe("no-visible-caller");
  });

  it("scriptEntry a script with no end of options, or one not last, is closed", () => {
    expect(scriptEntry("openapi-typescript a.yaml")).toBeUndefined();
    expect(scriptEntry("gen -- && echo done")).toBeUndefined();
  });
});
