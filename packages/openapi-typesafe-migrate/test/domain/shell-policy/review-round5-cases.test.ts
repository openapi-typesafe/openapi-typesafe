import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 5 of ADR-048 step 2 (cases50 to cases53): the text that `echo` or
 * `printf` writes into a second shell is a filled script. A `$` that the first shell's quotes
 * keep literal is an expansion of the second shell, so a name glued to it may be the generator.
 * bash 5 with its own `echo` and `printf` runs each case.
 */

/** Whether the tool renames or reports anything in a shell script. */
function isDecided(text: string): boolean {
  const found = scriptFindings(text, String);
  return found.edits.length > 0 || found.manualSteps.length > 0;
}

const NAME = "'openapi-typescript$V'";
const ARGS = "a.yaml -it";

describe("scriptFindings on text that echo or printf writes into a second shell", () => {
  it.for([
    [`eval "$(echo npx ${NAME} ${ARGS})"\n`, true],
    [`eval "$(echo npx openapi-typescript\\$V ${ARGS})"\n`, true],
    [`eval $(echo npx ${NAME} ${ARGS})\n`, true],
    [`sh -c "$(echo npx ${NAME} ${ARGS})"\n`, true],
    [`bash -c "$(echo npx 'openapi-typescript\${V}' ${ARGS})"\n`, true],
    [`eval "$(printf '%s ' npx ${NAME} ${ARGS})"\n`, true],
    [`eval "$(printf '%s\\n' "npx openapi-typescript\\$V ${ARGS}")"\n`, true],
    [`x=$(echo npx ${NAME} ${ARGS}); eval "$x"\n`, true],
    [`echo npx ${NAME} ${ARGS} | sh\n`, true],
    [`echo npx ${NAME} ${ARGS} | bash\n`, true],
    [`echo npx 'openapi-typescript'\\$V ${ARGS} | sh\n`, true],
    [`echo npx "openapi-typescript\\\${V}" ${ARGS} | sh\n`, true],
    [`eval "$(echo -n npx ${NAME} ${ARGS})"\n`, true],
    // A printf format the tool does not model: its words are decided as unread text.
    [`eval "$(printf 'npx %s ${ARGS}' ${NAME})"\n`, true],
    [`eval "$(printf 'npx openapi-typescript$V %s' a.yaml)"\n`, true],
    [`eval "$(printf npx\\ openapi-typescript\\$V\\ %s a.yaml)"\n`, true],
    // An old gap of rc.16 too: the second shell expands `$V` in its double quotes.
    [`eval "$(echo npx \\"openapi-typescript\\$V\\" ${ARGS})"\n`, true],
    // Controls: quotes that the second shell takes off keep `$V` literal there.
    [`eval "$(echo npx "'openapi-typescript\\$V'" ${ARGS})"\n`, false],
    [`sh <<< "npx 'openapi-typescript\\$V' ${ARGS}"\n`, false],
    [`echo npx ${NAME} ${ARGS}\n`, false],
  ] as const)("decides %j as bash runs it", ([text, isRun], context) => {
    const bash = bash5For(context);

    expect(secondShellRunsGenerator(bash, text)).toBe(isRun);
    expect(isDecided(text)).toBe(isRun);
  });

  // The second shell gives each word of the written text its role: `openapi-typescript.cmd` is
  // the bin as a program and a file name as an argument. The oracle knows no `.cmd` bin.
  it.for([
    [`eval "$(echo -n openapi-typescript.cmd ${ARGS})"\n`, true],
    [`eval "$(printf '%s ' a openapi-typescript.cmd)"\n`, false],
    [`eval "$(printf '%s\\n' a openapi-typescript.cmd)"\n`, true],
    [`eval "$(printf '%s;openapi-typescript.cmd ' a)"\n`, true],
  ] as const)("decides %j by the role of each written word", ([text, isDecidedHere]) => {
    expect(isDecided(text)).toBe(isDecidedHere);
  });

  // A format the tool does not model is unread: each of its words gets a step, never a rename,
  // even where bash would write the name as an argument.
  it.for([
    `eval "$(printf 'x%s ' openapi-typescript.cmd)"\n`,
    `eval "$(printf '%sx ' a openapi-typescript.cmd)"\n`,
  ])("gives each word of the unknown format in %j a step", (text) => {
    const found = scriptFindings(text, String);

    expect(found.edits).toEqual([]);
    expect(found.manualSteps).toEqual([
      expect.objectContaining({ kind: "old-name-in-command", word: "openapi-typescript.cmd" }),
    ]);
  });

  it("reports a form that is reported already once", () => {
    const text = `echo 'npx openapi-typescript$V ${ARGS}' | sh\n`;

    // The text that echo writes is decided where it runs, at the Source word that writes it.
    expect(scriptFindings(text, String).manualSteps).toEqual([
      { kind: "old-name-in-command", location: "5", word: `'npx openapi-typescript$V ${ARGS}'` },
    ]);
  });
});
