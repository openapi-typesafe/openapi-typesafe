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
  `sh <<< "${PROSE}"\n`,
  `bash -x <<< "${PROSE}"\n`,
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
  `f() { echo ${PROSE}; }\nf | run\n`,
  `run <<EOF\n${PROSE}\nEOF\n`,
  `cat <<< "${PROSE}"\n`,
];

/** A here-string that a program other than a shell may run: one step on its word as written. */
const HERE_STRING_COMMAND = [`read -r L <<< "${COMMAND}"; $L\n`, `run <<< "${COMMAND}"\n`];

/** Data that may run, holding a command that runs an old package: one step for it. */
const FALLBACK_COMMAND = [
  `echo ${COMMAND} | run\n`,
  `echo ${COMMAND} | xargs -I{} sh -c '{}'\n`,
  `run <(echo ${COMMAND})\n`,
  `mapfile -t L < <(echo ${COMMAND}); eval "\${L[0]}"\n`,
  `readarray -t L <<< "$(echo ${COMMAND})"\n`,
  `f() { echo ${COMMAND}; }\nf | run\n`,
  `f() { echo -e ${COMMAND}; }\nf | sh\n`,
  `f() { echo -n -e ${COMMAND}; }\nx=$(f); eval "$x"\n`,
  `f() { printf -- '%b ' ${COMMAND}; }\ng() { f; }\ng | sh\n`,
  `f() { echo ${COMMAND}; }\nf > t.sh; . ./t.sh\n`,
  `f() { echo ${COMMAND} > t.sh; }\nf; bash -x t.sh\n`,
  `echo ${COMMAND} | tee t.sh; cat t.sh | sh\n`,
  `echo ${COMMAND} > t.sh; cat t.sh > u.sh; source u.sh\n`,
  `run <<EOF\n${COMMAND}\nEOF\n`,
  `echo ${COMMAND} > t.sh; sh t.sh\n`,
  `echo ${COMMAND} > "$F"; sh "$F"\n`,
  `echo ${COMMAND} >&3\n`,
  `echo ${COMMAND} > /dev/stdout | run\n`,
  `gen() { echo ${COMMAND}; }\neval "$(eval "$(true)"; gen)"\n`,
  `echo ${COMMAND} 2>/dev/null >&1 | run\n`,
  `echo ${COMMAND} > >(sh)\n`,
  `echo ${COMMAND} | sh | run\n`,
  `echo ${COMMAND} | sed s/a/b/ | sh\n`,
];

/** Here-documents written to a file that a later command runs: one step for its command. */
const LINE = "npx openapi-typescript$V a.yaml -it";
const FILE_COMMAND = [
  `cat > t.sh <<'EOF'\n${LINE}\nEOF\n./t.sh\n`,
  `tee t.sh <<'EOF' >/dev/null\n${LINE}\nEOF\nsh t.sh\n`,
];

/**
 * Data that nothing runs, but whose file a use the tool does not model names (`sh -c` reads its
 * operand as a command line): not proven safe, so a step (ADR-048).
 */
const UNPROVEN = [
  `echo ${COMMAND} > t.sh; sh -c t.sh\n`,
  `echo ${COMMAND} > t.sh; sh -c 'echo t.sh'\n`,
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
  `echo ${COMMAND} > t.sh; git add t.sh; wc -l t.sh\n`,
  `echo ${COMMAND} > /dev/null; sh /dev/null\n`,
  `echo ${COMMAND} > ./-; echo hi | cat - | sh\n`,
  `gen() { echo ${COMMAND}; }\neval "$(true)"\ngen\n`,
  `echo ${COMMAND} > log; logger started\n`,
  `cat <<'EOF' > docs.md\n${LINE}\nEOF\nprettier --write docs.md\n`,
  `f() { echo ${COMMAND}; }\n`,
  `f() { echo ${COMMAND}; }\nf\n`,
  `f() { echo ${COMMAND}; }\nf > /dev/null\n`,
  `echo ${COMMAND} | curl -d @- https://example.com\n`,
  `echo ${COMMAND} | gh issue comment 1 --body-file -\n`,
  `echo ${COMMAND} | mailx -s hi a@b\n`,
  `echo ${COMMAND} 1>&2 | run\n`,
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

  it.for(HERE_STRING_COMMAND)("steps once on the here-string that %j may run", (text) => {
    expect(stepWords(text)).toEqual([`"${COMMAND}"`]);
  });

  it.for(FILE_COMMAND)("steps once on the command of the file that %j runs", (text) => {
    expect(stepWords(text)).toEqual(["openapi-typescript$V"]);
  });

  it.for(UNPROVEN)("steps once on the command of %j, whose file is not proven safe", (text) => {
    expect(stepWords(text)).toEqual([WORD]);
  });

  it.for(NOTHING)("decides nothing for %j, which nothing runs", (text) => {
    expect(stepWords(text)).toEqual([]);
  });

  it("renames the command of a here-string that a shell runs as its script", () => {
    const text = "sh <<< 'npx openapi-typescript a.yaml -it'\n";

    expect(stepWords(text)).toEqual(["rename:openapi-typescript", "rename:-it"]);
  });

  it("steps on a glued name that a filter passes to a shell", () => {
    const text = "echo 'npx o''penapi-typescript a.yaml -it' | sed s/a/b/ | sh\n";

    expect(stepWords(text)).toEqual(["'npx o''penapi-typescript a.yaml -it'"]);
  });
});
