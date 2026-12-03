import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";

/**
 * The two layers of the second-shell model (ADR-048). The precise layer reads text that reaches
 * a known shell as a script, so an argument of a command in it gets a step too. The fallback
 * reads other data that may run, and only a command whose program names an old package gets a
 * step. Prose (`hi 'openapi-typescript$V'`) tells them apart: the precise layer steps on it,
 * the fallback does not.
 */

const PROSE = "hi 'openapi-typescript$V' a.yaml";
const COMMAND = "npx 'openapi-typescript$V' a.yaml -it";
const WORD = "'openapi-typescript$V'";

/** The words of the steps of a script, and whether it renames anything. */
function stepWords(text: string): readonly string[] {
  const found = scriptFindings(text, String);
  const renames = found.edits.map((edit) => `rename:${text.slice(edit.start, edit.end)}`);
  const steps = found.manualSteps.map((step) => ("word" in step ? String(step.word) : step.kind));
  return [...renames, ...steps];
}

/** Texts that reach a known shell: the precise layer reads them, prose included. */
const PRECISE = [
  `echo ${PROSE} | source /dev/stdin\n`,
  `echo ${PROSE} | . /dev/stdin\n`,
  `echo ${PROSE} | bash /dev/stdin\n`,
  `echo ${PROSE} | bash -x /dev/fd/0\n`,
  `. <(echo ${PROSE})\n`,
  `source <(echo ${PROSE})\n`,
  `bash <(echo ${PROSE})\n`,
  `bash -x <(echo ${PROSE})\n`,
  `echo ${PROSE} | sed s/a/b/ | sh\n`,
];

/** Data that may run but reaches no known shell: prose in it gets no step. */
const FALLBACK_PROSE = [
  `echo ${PROSE} | run\n`,
  `echo ${PROSE} | cat | run\n`,
  `echo ${PROSE} | sed s/a/b/ | run\n`,
  `run <(echo ${PROSE})\n`,
  `mapfile L < <(echo ${PROSE})\n`,
  `f() { echo ${PROSE}; }\n`,
  `run <<EOF\n${PROSE}\nEOF\n`,
];

/** Data that may run, holding a command that runs an old package: one step for it. */
const FALLBACK_COMMAND = [
  `echo ${COMMAND} | run\n`,
  `echo ${COMMAND} | xargs -I{} sh -c '{}'\n`,
  `run <(echo ${COMMAND})\n`,
  `mapfile -t L < <(echo ${COMMAND}); eval "\${L[0]}"\n`,
  `readarray -t L <<< "$(echo ${COMMAND})"\n`,
  `f() { echo ${COMMAND}; }\n`,
  `f() { echo -e ${COMMAND}; }\n`,
  `f() { echo -n -e ${COMMAND}; }\n`,
  `f() { printf -- '%b ' ${COMMAND}; }\n`,
  `run <<EOF\n${COMMAND}\nEOF\n`,
  `echo ${COMMAND} > t.sh; sh t.sh\n`,
  `echo ${COMMAND} > "$F"; sh "$F"\n`,
  `echo ${COMMAND} >&3\n`,
  `echo ${COMMAND} > >(sh)\n`,
  `echo ${COMMAND} | sh | run\n`,
  `echo ${COMMAND} | sed s/a/b/ | sh\n`,
];

/** Data that no program runs: a program drops it, or it goes to the terminal or a plain file. */
const NOTHING = [
  `echo ${COMMAND} | pbcopy\n`,
  `echo ${COMMAND} | wc -l\n`,
  `echo ${COMMAND} | grep -q x\n`,
  `echo ${COMMAND} | grep -q x | run\n`,
  `echo ${COMMAND} | grep -c x\n`,
  `echo ${COMMAND} | grep --count x\n`,
  `echo ${COMMAND} | grep x\n`,
  `echo ${COMMAND} | cat f | run\n`,
  `echo ${COMMAND} > t.sh\n`,
  `echo ${COMMAND} > "$F"\n`,
  `echo ${COMMAND} >&2\n`,
  `echo ${COMMAND} > /dev/null; cat /dev/null\n`,
  `cat <(echo ${COMMAND})\n`,
  `bash <(echo ${COMMAND})x\n`,
  `bash -c 'cat' <(echo ${PROSE})\n`,
  `run <(echo ${PROSE}) <(echo ${PROSE})\n`,
];

describe("the precise layer and the fallback of the second-shell model", () => {
  it.for(PRECISE)("steps on the prose that %j gives a known shell", (text) => {
    expect(stepWords(text)).toEqual([WORD]);
  });

  it.for(FALLBACK_PROSE)("gives no step to the prose of %j", (text) => {
    expect(stepWords(text)).toEqual([]);
  });

  it.for(FALLBACK_COMMAND)("steps once on the command that %j may run", (text) => {
    expect(stepWords(text)).toEqual([WORD]);
  });

  it.for(NOTHING)("decides nothing for %j, which nothing runs", (text) => {
    expect(stepWords(text)).toEqual([]);
  });

  it("steps on a glued name that a filter passes to a shell", () => {
    const text = "echo 'npx o''penapi-typescript a.yaml -it' | sed s/a/b/ | sh\n";

    expect(stepWords(text)).toEqual(["'npx o''penapi-typescript a.yaml -it'"]);
  });
});
