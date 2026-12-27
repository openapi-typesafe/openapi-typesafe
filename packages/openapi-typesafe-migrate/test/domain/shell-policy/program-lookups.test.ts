import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { applyTextEdits } from "../../../src/domain/text-edits.js";

/**
 * Round 29: `type`, `which` and `hash` look a program up as `command -v` does, so the name they
 * look up is renamed with the install and the run that they guard.
 */

const migrated = (script: string) => {
  const found = scriptFindings(script, () => "gen.sh");
  return { text: applyTextEdits(script, found.edits), steps: found.manualSteps };
};

const RUN = "openapi-typescript a.yaml -o x.ts";
const NEW_RUN = "openapi-typesafe a.yaml -o x.ts";

describe("program lookups", () => {
  it.each(["command -v", "type", "type -p", "which", "which -a", "hash"])(
    "%s renames the name it looks up with the install and the run",
    (lookup) => {
      const script = `${lookup} openapi-typescript >/dev/null || npm i -g openapi-typescript\n${RUN}\n`;

      const { text, steps } = migrated(script);

      expect(text).toBe(
        `${lookup} openapi-typesafe >/dev/null || npm i -g openapi-typesafe\n${NEW_RUN}\n`,
      );
      expect(steps).toEqual([]);
    },
  );

  it("hash -p gives the name a file: the name is renamed, the file is not", () => {
    const script = `hash -p ./tools/gen openapi-typescript\n${RUN}\n`;

    expect(migrated(script).text).toBe(`hash -p ./tools/gen openapi-typesafe\n${NEW_RUN}\n`);
  });
});
