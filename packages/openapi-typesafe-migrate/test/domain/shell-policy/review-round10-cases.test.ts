import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 10 of ADR-048 step 2: holes in what counts as a use of data or as a
 * safe one. A shell run of a file that a glob, an expansion, `{}`, `xargs` or `find -exec`
 * names may run any written file; git runs its arguments but for a few subcommands; a command
 * substitution in an argument of a safe program is decided by itself; and `exec >…` and `tee`
 * send a writer's output to files.
 */

/** How many renames and steps the tool gives a shell script. */
function findings(text: string): number {
  const found = scriptFindings(text, String);
  return found.edits.length + found.manualSteps.length;
}

const VALUE = "x='npx openapi-typescript$V a.yaml'";
const WRITE = "echo npx 'openapi-typescript$V' a.yaml > g.sh";

/** A written file that a run whose file word is more than plain text may run. */
const ANY_FILE = [
  `${WRITE}; sh g*.sh\n`,
  `${WRITE}; for f in *.sh; do sh "$f"; done\n`,
  `mkdir -p s; echo npx 'openapi-typescript$V' a.yaml > s/gen.sh; for f in s/*; do bash "$f"; done\n`,
  `${WRITE}; sh $(ls *.sh)\n`,
  `${WRITE}; find . -name '*.sh' -exec sh {} \\;\n`,
  `${WRITE}; ls *.sh | xargs -n1 sh\n`,
  `${WRITE}; n=g; source $n.sh\n`,
  `${WRITE}; n=.sh; source g$n\n`,
  `${WRITE}; d=.; "$d"/g.sh\n`,
  `${WRITE}; echo g.sh > list; xargs sh < list\n`,
  `f() { echo npx 'openapi-typescript$V' a.yaml; }; f > g.sh; sh g*.sh\n`,
  `echo npx 'openapi-typescript$V' a.yaml | tee g.sh >/dev/null; sh g*.sh\n`,
];

/** Data that git runs: an alias, a pager, an `--exec`, or a function that takes git's name. */
const GIT = [
  `git() { shift 2; "$@"; }; ${WRITE}; git bisect run sh g.sh\n`,
  `${VALUE}; git -c alias.g="!$x" g\n`,
  `git() { bash -c "\${2#core.pager=}"; }; ${VALUE}; git -c core.pager="$x" log -1\n`,
  `${VALUE}; git config alias.g "!$x"; git g\n`,
  `git() { [ "$1" = rebase ] && bash -c "$3"; }; ${VALUE}; git rebase --exec "$x" HEAD~1\n`,
  `git() { bash -c "$3"; }; ${VALUE}; git submodule foreach "$x"\n`,
  `git() { bash -c "$2"; }; ${VALUE}; git add "$x"\n`,
  `${VALUE}; GIT_PAGER=$x git log\n`,
  `${VALUE}; export y=$x; git log\n`,
  "c='npx openapi-typescript$V a.yaml'; f() { local -x y=$c; git log; }; f\n",
];

/** A command substitution in an argument of a safe program, decided by itself. */
const SUBSTITUTIONS = [
  `${VALUE}; rm -f "$(echo "$x" | sh)"\n`,
  `${VALUE}; touch "$(echo "$x" | bash)"\n`,
  `${VALUE}; touch "a\`echo "$x" | bash\`"\n`,
];

/** A writer's output that `exec >…` or `tee` sends to a file that runs, or to a shell. */
const OUTPUTS = [
  `${VALUE}; exec > >(sh); echo "$x"\n`,
  `${VALUE}; exec > g.sh; echo "$x"; exec >/dev/tty; sh g.sh\n`,
  `${VALUE}; exec 3>&1 > g.sh; echo "$x"; exec 1>&3; sh g.sh\n`,
  `${VALUE}; echo "$x" | tee g.sh >/dev/null; sh g.sh\n`,
  `${VALUE}; printf '%s' "$x" | tee g.sh; sh g.sh\n`,
  "exec > g.sh; echo npx 'openapi-typescript$V' a.yaml; exec >/dev/tty; sh g.sh\n",
  `f() { exec > g.sh; }; ${VALUE}; f; echo "$x"\n`,
  `${VALUE}; exec 1>&3; echo "$x"\n`,
  // An `exec` in a pipe changes nothing, but it is not one the tool follows.
  `${VALUE}; exec >/dev/null | cat; echo "$x"\n`,
  // A substitution takes the output of its commands, wherever `exec` sent the script's.
  "exec >/dev/null; y=$(echo npx 'openapi-typescript$V' a.yaml); eval \"$y\"\n",
  "exec >/dev/null; { echo npx 'openapi-typescript$V' a.yaml; } | sh\n",
  // A substitution in a redirected compound still takes the output of its own commands.
  "f() { echo npx 'openapi-typescript$V' a.yaml; }; { eval \"$(f)\"; } > /dev/null\n",
  // A writer whose output goes to a file names `g.sh` in no proven safe use, though no model
  // of the data flow reads that file (`make -f mk` runs its recipe).
  `${WRITE}; echo 'all: ; sh g.sh' > mk; make -f mk\n`,
  `${WRITE}; echo g.sh > list; parallel sh :::: list\n`,
  // A compound's redirect, and that of a function's body, send the output of the commands in it.
  "{ echo npx 'openapi-typescript$V' a.yaml; } > g.sh; sh g.sh\n",
  "while true; do echo npx 'openapi-typescript$V' a.yaml; break; done > g.sh; . ./g.sh\n",
  "f() { echo npx 'openapi-typescript$V' a.yaml; } > g.sh; f; sh g.sh\n",
  `${VALUE}; f() { echo "$x"; } > g.sh; f; sh g.sh\n`,
  "{ { echo npx 'openapi-typescript$V' a.yaml; } | cat; } > g.sh; sh g.sh\n",
  "{ echo npx 'openapi-typescript$V' a.yaml; } | cat > g.sh; sh g.sh\n",
  "exec > g.sh; { echo npx 'openapi-typescript$V' a.yaml; } 2>/dev/null; exec >/dev/tty; sh g.sh\n",
];

/** Texts that bash runs no generator for, whose holders are used only in proven safe ways. */
const QUIET = [
  `${VALUE}; rm -f "$x"\n`,
  `${VALUE}; touch "a$x$(date)"\n`,
  `${VALUE}; echo "$x" | tee log.txt >/dev/null\n`,
  `${VALUE}; exec > out.log; echo "$x"\n`,
  `${VALUE}; exec >/dev/null; echo "$x"\n`,
  // `exec` with a program runs it in place of the shell: it sends no later output anywhere.
  `${VALUE}; exec true > g.sh; echo "$x"; sh g.sh\n`,
  `${VALUE}; f() { local y=$x; echo "$y"; }; f\n`,
  `${VALUE}; git commit -m "$x"; git log -1 "$x"\n`,
  `${WRITE}; git add g.sh; git status; git diff g.sh\n`,
  `${WRITE}; sh ./other.sh\n`,
  `${WRITE}; find . -name '*.sh' -print\n`,
  `${VALUE}; if true; then echo "$x"; fi >> README.md\n`,
  `${VALUE}; { echo "$x"; } >> README.md\n`,
  `${VALUE}; { echo hi; } > "/tmp/$x.log"\n`,
  "f() { echo npx 'openapi-typescript$V' a.yaml; } > /dev/null; f | sh\n",
  "{ { echo npx 'openapi-typescript$V' a.yaml; } | grep -q x; } > g.sh; sh g.sh\n",
  // A run of every file runs no function's output that goes to the terminal.
  "f() { echo npx 'openapi-typescript$V' a.yaml; }; f; sh g*.sh\n",
];

describe("scriptFindings on the uses of round 10", () => {
  it.for([...ANY_FILE, ...GIT, ...SUBSTITUTIONS, ...OUTPUTS])("decides %j once", (text) => {
    expect(findings(text)).toBe(1);
  });

  it.for(QUIET)("decides nothing for %j, where bash runs no generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(findings(text)).toBe(0);
  });
});
