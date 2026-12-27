import { describe, expect, it } from "vitest";
import { lexShell } from "../../src/domain/shell-lexer/shell-lexer.js";
import { parseShell } from "../../src/domain/shell-parser/shell-parser.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * A later definition of a function replaces its body for the calls after it only where the
 * script runs it on every path (ADR-048, round 26, stage d): not in a list that `&` ends, which
 * bash runs in a subshell, and not after `&&` or `||`, which may not run it. Elsewhere the call
 * may reach the generator, so its old flags are renamed with it or get a step, never left apart.
 */

const SCRIPT = "ci/run.sh";
const MANIFEST = JSON.stringify({
  devDependencies: { "openapi-typescript": "^7" },
  scripts: { gen: `bash ${SCRIPT}` },
});
const GENERATOR = 'gen() { npx openapi-typescript a.yaml "$@"; }';
const ECHO = 'gen() { echo "$@"; }';
const NEW_NAME = "npx openapi-typesafe a.yaml";
const OLD_CALL = "gen -it";

/** The script after the migration and whether a caller step names its call. */
async function migrated(script: string) {
  const result = await migratedMakefile({ "package.json": MANIFEST, [SCRIPT]: script }, {});
  const isStepped = result.allSteps.some(({ kind }) => kind === "caller-arguments");
  return { text: result.files[SCRIPT] ?? "", isStepped };
}

describe("migrateProject and a redefinition that may not hold at the call", () => {
  it.each([
    ["in a group that & ends", `${GENERATOR}\n{ ${ECHO}; } &\nwait\ngen -it\n`],
    ["after false &&", `${GENERATOR}\nfalse && ${ECHO}\ngen -it\n`],
    ["after true ||", `${GENERATOR}\ntrue || ${ECHO}\ngen -it\n`],
  ])("migrateProject never leaves the old flag apart from the new name %s", async (_, script) => {
    const { text, isStepped } = await migrated(script);

    // A half rename: the new generator, and a call that still passes it the old flag, unnamed.
    const isHalf = text.includes(NEW_NAME) && text.includes(OLD_CALL) && !isStepped;
    expect(isHalf).toBe(false);
  });

  it("migrateProject still reads a redefinition at the top as the one the call runs", async () => {
    const { isStepped } = await migrated(`${GENERATOR}\n${ECHO}\ngen -it\n`);

    expect(isStepped).toBe(false);
  });
});

describe("parseShell and the lists that & ends", () => {
  it("parseShell marks a list that & ends, and no other", () => {
    const text = "a & b; c &\nd\n";

    const { body } = parseShell(text, lexShell({ text }).tokens);

    expect(body.map((list) => list.isBackground === true)).toEqual([true, false, true, false]);
  });
});
