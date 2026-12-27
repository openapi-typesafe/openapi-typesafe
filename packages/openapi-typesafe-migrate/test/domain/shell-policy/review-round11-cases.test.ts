import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 11 of ADR-048 step 2: the destination analysis concludes "safe" only
 * when it is certain. A file that a program reads on its own (git hooks and config, `.npmrc`,
 * a shell's startup files) may run what is written there; a process substitution is no plain
 * file; an `exec` in a branch may or may not change where output goes; and `>&2` follows the
 * error wherever the redirections around it send it.
 */

/** How many renames and steps the tool gives a shell script. */
function findings(text: string): number {
  const found = scriptFindings(text, String);
  return found.edits.length + found.manualSteps.length;
}

const VALUE = "x='npx openapi-typescript$V a.yaml'";
const LINE = "echo npx 'openapi-typescript$V' a.yaml";
const HOOK = ".git/hooks/pre-commit";

/** Text written to a file that a program reads on its own, as config or hooks. */
const CONFIG = [
  `git init -q r; cd r; ${LINE} > ${HOOK}; chmod +x ${HOOK}; git commit -q -m m\n`,
  `${VALUE}; git init -q r; cd r; printf '%s\\n' "$x" > ${HOOK}; git commit -q -m m\n`,
  `${VALUE}; printf '[diff]\\n\\texternal = %s\\n' "$x" >> .git/config; git diff\n`,
  "printf '[diff]\\n\\texternal = npx openapi-typescript$V a.yaml\\n' >> .git/config; git diff\n",
  `${VALUE}; echo "* diff=g" > .gitattributes; printf 'cmd = %s\\n' "$x" >> ~/.gitconfig\n`,
  `${VALUE}; echo "script-shell = $x" > .npmrc; npm run build\n`,
  `${VALUE}; echo "$x" >> ~/.bashrc\n`,
  `${VALUE}; echo "$x" > .envrc; direnv allow\n`,
  `${LINE} > hook.sh; cp hook.sh ${HOOK}\n`,
  `${LINE} > hook.sh; cat hook.sh > ${HOOK}\n`,
];

/** A process substitution as a file argument: what goes through it may run. */
const PROCESSES = [
  `${VALUE}; echo "$x" | tee >(sh) >/dev/null; wait\n`,
  `${VALUE}; cat <(echo "$x") | sh\n`,
  `${VALUE}; cat < <(echo "$x") | sh\n`,
  `${VALUE}; sort <(echo "$x") | bash\n`,
  // `>(…)` is written to, not read: its commands write where the command's output goes.
  `${VALUE}; wc -l >(echo "$x") | sh\n`,
];

/** An `exec` in a branch or a loop: the output after it goes to either place. */
const BRANCHES = [
  `${VALUE}; if true; then exec > g.sh; else exec > /dev/null; fi; echo "$x"; exec >&2; sh g.sh\n`,
  `${VALUE}; if false; then exec > /dev/null; else exec > g.sh; fi; echo "$x"; exec >&2; sh g.sh\n`,
  `${VALUE}; exec > g.sh; if false; then exec > /dev/null; fi; echo "$x"; exec >&2; sh g.sh\n`,
  `${VALUE}; for i in 1; do exec > g.sh; done; echo "$x"; exec >&2; sh g.sh\n`,
  `${VALUE}; exec 2> g.sh; if false; then exec 2>/dev/null; fi; echo "$x" >&2; sh g.sh\n`,
  `${VALUE}; [ -t 0 ] || exec > g.sh; echo "$x"; exec >&2; sh g.sh\n`,
  `${VALUE}; true && exec > g.sh; echo "$x"; exec > /dev/null; sh g.sh\n`,
];

/** `>&2` or `1>&2` inside a group or a function whose error goes to the pipe. */
const DESCRIPTORS = [
  `${VALUE}; { echo "$x" >&2; } 2>&1 > /dev/null | sh\n`,
  `${VALUE}; { echo "$x" >&2; } 2>&1 | sh\n`,
  `${VALUE}; { echo "$x" 1>&2; } 2>&1 | sh\n`,
  `${VALUE}; f() { echo "$x" >&2; }; f 2>&1 | sh\n`,
  `${VALUE}; f() { echo "$x" >&2; }; f |& sh\n`,
  `${VALUE}; { echo "$x" >&2; } |& sh\n`,
];

/** Texts that bash runs no generator for, whose holders are used only in proven safe ways. */
const QUIET = [
  `${VALUE}; { echo "$x"; } 2>&1 >/dev/null | sh\n`,
  `${VALUE}; { echo "$x"; } >/dev/null 2>&1 | sh\n`,
  `${VALUE}; echo "$x" >/dev/null 2>&1 | sh\n`,
  `${VALUE}; f() { echo "$x" >&2; }; f | sh\n`,
  `${VALUE}; f() { echo "$x" >&2; }; f 2>/dev/null | sh\n`,
  `${VALUE}; exec 2>/dev/null; { echo "$x" >&2; } | sh\n`,
  `${VALUE}; exec 2>&1; echo "$x" >&2 | sh\n`,
  `${VALUE}; echo "$x" 2>/dev/null >&2 |& sh\n`,
  // The pipe of `|&` takes the error after the command's own redirections: here the terminal.
  `${VALUE}; echo "$x" >&2 |& sh\n`,
  `${VALUE}; wc -l <(echo "$x")\n`,
  `${VALUE}; cat <(echo "$x") > /dev/null\n`,
  `${VALUE}; for i in 1; do exec > g.sh; done; exec > /dev/null; echo "$x"; sh g.sh\n`,
  `${VALUE}; if true; then exec > g.sh; fi; echo "$x"; exec >/dev/tty; cat g.sh > /dev/null\n`,
  `${VALUE}; echo "$x" > notes/.git.txt; echo "$x" > gitconfig.md\n`,
];

/** Uses the oracle cannot run, which are proven safe: `curl` sends the text, never runs it. */
const SAFE_UNRUN = [`${VALUE}; curl -s -d "$x" https://example.invalid/hook\n`];

describe("scriptFindings on the uses of round 11", () => {
  it.for([...CONFIG, ...PROCESSES, ...BRANCHES, ...DESCRIPTORS])("decides %j once", (text) => {
    expect(findings(text)).toBe(1);
  });

  it.for(QUIET)("decides nothing for %j, where bash runs no generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(findings(text)).toBe(0);
  });

  it.for(SAFE_UNRUN)("decides nothing for %j, a proven safe use", (text) => {
    expect(findings(text)).toBe(0);
  });
});
