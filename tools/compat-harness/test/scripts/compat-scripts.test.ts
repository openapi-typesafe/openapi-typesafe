import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SCRIPTS_DIRECTORY = fileURLToPath(new URL("../../scripts/", import.meta.url));
/** How the scripts write a label variable of compat-labels.sh: `"${NAME}"`. */
const labelVariable = (name: string): string => ["$", "{", name, "}"].join("");
const FORK_BASE = labelVariable("FORK_BASE_LABEL");
const UPSTREAM = labelVariable("UPSTREAM_LABEL");
const CURRENT = labelVariable("CURRENT_LABEL");

/** One `compare` or `report` call of a script: its golden and candidate label and its options. */
interface ComparisonCall {
  readonly golden: string;
  readonly candidate: string;
  readonly isExact: boolean;
}

/** The commands of a script, one per logical line (continued lines joined). */
function logicalLines(script: string): string[] {
  return script.replace(/\\\n\s*/g, " ").split("\n");
}

/**
 * Every comparison call of a script: `harness compare|report --golden X --candidate Y ...`, or the
 * `report X Y ...` function of run-compat.sh.
 */
function comparisonCalls(fileName: string): ComparisonCall[] {
  const script = readFileSync(`${SCRIPTS_DIRECTORY}${fileName}`, "utf8");
  return logicalLines(script).flatMap((line) => {
    const harnessCall = /^\s*harness (?:compare|report) --golden "([^"]+)" --candidate "([^"]+)"/;
    const functionCall = /^\s*report "([^"]+)" "([^"]+)"/;
    const match = harnessCall.exec(line) ?? functionCall.exec(line);
    const [, golden = "", candidate = ""] = match ?? [];
    // The body of the `report` function passes its arguments on; its calls are checked instead.
    if (match === null || golden === "$1") {
      return [];
    }
    return [{ golden, candidate, isExact: /\s--exact\b/.test(line) }];
  });
}

describe("compatibility scripts", () => {
  it.each([
    ["run-compat.sh", 4],
    ["merge-compat.sh", 2],
  ])(
    "%s compares upstream with the fork base exactly and the current build with intentional differences",
    (fileName, callCount) => {
      const calls = comparisonCalls(fileName);

      expect(calls).toHaveLength(callCount);
      for (const call of calls) {
        const pair = `${call.golden} ${call.candidate}`;
        expect([`${UPSTREAM} ${FORK_BASE}`, `${FORK_BASE} ${CURRENT}`]).toContain(pair);
        expect(call.isExact).toBe(call.golden === UPSTREAM);
      }
    },
  );

  it("run-compat.sh times the too-slow cases again once, after the gate generations, before compare", () => {
    const lines = logicalLines(readFileSync(`${SCRIPTS_DIRECTORY}run-compat.sh`, "utf8"));
    const indexesOf = (pattern: RegExp) =>
      lines.flatMap((line, index) => (pattern.test(line) ? [index] : []));
    const remeasureCall = new RegExp(
      `^harness remeasure --golden "\\${FORK_BASE}" --golden-cli "\\$\\{FORK_BASE_CLI\\}" +` +
        `--candidate "\\${CURRENT}" --cli "\\$\\{CURRENT_CLI\\}"$`,
    );

    const remeasures = indexesOf(remeasureCall);
    const [firstCompare = -1] = indexesOf(/^harness compare /);
    const gateGenerations = indexesOf(/^generate "/).filter((index) => index < firstCompare);

    expect(remeasures).toHaveLength(1);
    expect(gateGenerations).toHaveLength(3);
    expect(remeasures[0]).toBeGreaterThan(Math.max(...gateGenerations));
    expect(remeasures[0]).toBeLessThan(firstCompare);
  });

  it.each([
    [0, 0],
    [1, 0],
    [2, 2],
    [137, 137],
  ])("accept_findings after exit code %i ends the script with %i", (code, expected) => {
    const script =
      `source "${SCRIPTS_DIRECTORY}compat-exit.sh"\n` +
      `(exit ${code}) || accept_findings $?\n` +
      "exit 0\n";

    const run = () => execFileSync("bash", ["-c", script], { stdio: "pipe" });

    if (expected === 0) {
      expect(run).not.toThrow();
    } else {
      expect(run).toThrow(expect.objectContaining({ status: expected }));
    }
  });
});
