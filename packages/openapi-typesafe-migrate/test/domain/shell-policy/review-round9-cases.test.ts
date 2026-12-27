import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 9 of ADR-048 step 2: data text gives a step unless every use of
 * what holds it is proven safe. A variable, file or function that a word names in a use the
 * tool does not model (`cd`, `mv`, `trap`, `${!n}`, a function argument, `for c in "${a[@]}"`,
 * `F=g.sh`, `$g`) may run its text, so the text is decided, as steps only. Some of these cases
 * run nothing in bash (`command f` runs no function), but they are not proven safe either.
 */

/** How many renames and steps the tool gives a shell script. */
function findings(text: string): number {
  const found = scriptFindings(text, String);
  return found.edits.length + found.manualSteps.length;
}

/** Variables that hold a command line and reach a shell through a use the tool does not model. */
const VARIABLES = [
  'echo "npx openapi-typescript\\$V a.yaml" | sh\n',
  'x="npx openapi-typescript\\$V a.yaml"; eval "$x"\n',
  "x='npx openapi-typescript$V a.yaml'; eval \"$x\"\n",
  "x='npx openapi-typescript$V a.yaml'; eval $x\n",
  "x='npx openapi-typescript$V a.yaml'; y=$x; eval \"$y\"\n",
  'x=\'npx openapi-typescript$V a.yaml\'; y="$x"; z=$y; eval "$z"\n',
  "x='npx openapi-typescript$V a.yaml'; sh -c \"$x\"\n",
  "x='npx openapi-typescript$V a.yaml'; bash -c \"$x\"\n",
  "x='npx openapi-typescript$V a.yaml'; echo \"$x\" | sh\n",
  "x='npx openapi-typescript$V a.yaml'; sh <<< \"$x\"\n",
  "x='npx openapi-typescript$V a.yaml'; printf '%s\\n' \"$x\" | bash\n",
  'x=\'npx openapi-typescript$V a.yaml\'; f() { eval "$1"; }; f "$x"\n',
  "x='npx openapi-typescript$V a.yaml'; f() { eval \"$x\"; }; f\n",
  "x='npx openapi-typescript$V a.yaml'; trap \"$x\" EXIT\n",
  `x='npx openapi-typescript$V a.yaml'; a=("$x"); eval "\${a[0]}"\n`,
  `a=('npx openapi-typescript$V a.yaml'); eval "\${a[0]}"\n`,
  `a=('npx openapi-typescript$V a.yaml'); for c in "\${a[@]}"; do eval "$c"; done\n`,
  `declare -A m=([gen]='npx openapi-typescript$V a.yaml'); eval "\${m[gen]}"\n`,
  `x='npx openapi-typescript$V a.yaml'; n=x; eval "\${!n}"\n`,
  'x=\'npx openapi-typescript$V a.yaml\'; n=x; eval "eval \\"\\$$n\\""\n',
  "x='npx openapi-typescript$V a.yaml'; export x; sh -c 'eval \"$x\"'\n",
  "x='npx openapi-typescript$V a.yaml' sh -c 'eval \"$x\"'\n",
  'CMD=\'npx openapi-typescript$V a.yaml\'\nrun() { echo "+ $*"; eval "$@"; }\nrun "$CMD"\n',
  'printf "npx openapi-typescript\\$V\\n" | bash\n',
  "printf 'npx openapi-typescript$V\\n' | bash\n",
  'printf "npx openapi-typescript\\$V a.yaml" > g.sh; bash g.sh\n',
  "echo 'npx openapi-typescript$V a.yaml' > g.sh; bash g.sh\n",
  'echo "npx openapi-typescript\\$V a.yaml" >> g.sh; bash g.sh\n',
  "eval \"$(echo 'npx openapi-typescript$V a.yaml')\"\n",
  'eval "$(printf \'%s\' "npx openapi-typescript\\$V a.yaml")"\n',
  "x=$(printf '%s' 'npx openapi-typescript$V a.yaml'); eval \"$x\"\n",
  'x=\'npx openapi-typescript$V a.yaml\'\nif [ -n "$RUN" ]; then eval "$x"; fi\n',
  "x='npx openapi-typescript$V a.yaml'\ncase $1 in *) eval \"$x\";; esac\n",
  "x='npx openapi-typescript$V a.yaml'\nwhile false; do :; done; eval \"$x\"\n",
  `x='npx openapi-typescript$V a.yaml'\n: "\${y:=$x}"; eval "$y"\n`,
  `x='npx openapi-typescript$V a.yaml'\ny=\${x}; eval "$y"\n`,
  "x='npx openapi-typescript$V a.yaml'\nreadonly y=$x; eval \"$y\"\n",
  "x='npx openapi-typescript$V a.yaml'\nlocal_f() { local y=$x; eval \"$y\"; }; local_f\n",
  `x='npx openapi-typescript$V a.yaml'\ny="\${x% a.yaml} b.yaml"; eval "$y"\n`,
  "x='npx openapi-typescript$V'\neval \"$x a.yaml\"\n",
  "x='openapi-typescript$V'\neval \"npx $x a.yaml\"\n",
  "x='openapi-typescript$V'\nsh -c \"npx $x a.yaml\"\n",
  "x='$V'\neval \"npx openapi-typescript$x a.yaml\"\n",
  'CMD=\'npx openapi-typescript@$VER a.yaml\'\nrun() { echo "+ $*"; eval "$@"; }\nrun "$CMD"\n',
  'CMD=\'npx openapi-typescript a.yaml -o $OUT\'\nrun() { echo "+ $*"; eval "$@"; }\nrun "$CMD"\n',
  'CMD=\'npx openapi-typescript$V a.yaml\'\nrun() { eval "$@"; }\nrun "$CMD"\n',
  `CMD='npx openapi-typescript\${SUFFIX} a.yaml'\necho "$CMD" | sh\n`,
  "CMD='$NPX openapi-typescript a.yaml'\necho \"$CMD\" | sh\n",
  'CMD=\'npx "openapi-typescript$V" a.yaml\'\necho "$CMD" | bash\n',
];

/** Files and function outputs that a use the tool does not model may run. */
const FILES = [
  "echo npx 'openapi-typescript$V' a.yaml > ./g.sh; sh g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; sh ./g.sh\n",
  "mkdir -p d; echo npx 'openapi-typescript$V' a.yaml > d/g.sh; sh ./d/g.sh\n",
  "DIR=d; mkdir -p $DIR; echo npx 'openapi-typescript$V' a.yaml > $DIR/g.sh; sh \"$DIR/g.sh\"\n",
  'DIR=d; mkdir -p "$DIR"; echo npx \'openapi-typescript$V\' a.yaml > "$DIR/g.sh"; sh $DIR/g.sh\n',
  "echo npx 'openapi-typescript$V' a.yaml > 'g.sh'; sh \"g.sh\"\n",
  "echo true > g.sh; echo npx 'openapi-typescript$V' a.yaml > g.sh; sh g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; echo true > g.sh; sh g.sh\n",
  "echo true > g.sh; echo npx 'openapi-typescript$V' a.yaml >> g.sh; sh g.sh\n",
  "mkdir -p d; cd d; echo npx 'openapi-typescript$V' a.yaml > g.sh; cd ..; sh d/g.sh\n",
  "mkdir -p d; echo npx 'openapi-typescript$V' a.yaml > d/g.sh; cd d; sh g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; chmod +x g.sh && ./g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; chmod +x g.sh; exec ./g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; nohup sh g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; bash -x g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; sh -e g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; sh -eu g.sh x\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; bash -- g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; bash -o pipefail g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; env bash g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; sudo sh g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; timeout 9 bash g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; F=g.sh; sh \"$F\"\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; source g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; bash < g.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; sh -c \"$(cat g.sh)\"\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; mv g.sh h.sh; sh h.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml > g.sh; cp g.sh h.sh; sh h.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml | tee g.sh >/dev/null; sh g.sh\n",
  "f() { echo true; }; f() { echo npx 'openapi-typescript$V' a.yaml; }; f | sh\n",
  "f() { echo npx 'openapi-typescript$V' a.yaml; }; f() { echo true; }; f | sh\n",
  "f() { echo npx 'openapi-typescript$V' a.yaml; }; g=f; $g | sh\n",
  "f() { echo npx 'openapi-typescript$V' a.yaml; }; g=f; eval \"$($g)\"\n",
  "f() { echo npx 'openapi-typescript$V' a.yaml; }; \"f\" | sh\n",
  "f() { echo npx 'openapi-typescript$V' a.yaml; }; command f | sh\n",
  "f() { echo npx 'openapi-typescript$V' a.yaml; }; f > g.sh; sh g.sh\n",
  "f() { echo npx 'openapi-typescript$V' a.yaml; }; out=$(f); eval \"$out\"\n",
  "f() { g; }; g() { echo npx 'openapi-typescript$V' a.yaml; }; f | sh\n",
  `a=(npx 'openapi-typescript$V' a.yaml); "\${a[@]}"\n`,
  `a=(npx 'openapi-typescript$V' a.yaml); eval "\${a[@]}"\n`,
  `a=(npx 'openapi-typescript$V' a.yaml); b=("\${a[@]}"); eval "\${b[*]}"\n`,
  `a=(npx 'openapi-typescript$V' a.yaml); sh -c "\${a[*]}"\n`,
  `a=(npx 'openapi-typescript$V' a.yaml); printf '%s ' "\${a[@]}" | sh\n`,
];

/** Texts that bash runs no generator for, and whose holders are used only in proven safe ways. */
const QUIET = [
  'x="npx \'openapi-typescript\\$V\'"; eval "$x"\n',
  'CMD=\'npx $PKG a.yaml\'\nrun() { eval "$@"; }\nrun "$CMD"\n',
  "x='npx openapi-typescript$V a.yaml'\necho \"$x\"\n",
  "x='npx openapi-typescript$V a.yaml'\necho \"Run: $x\" >> README.md\n",
  `a=(); a+=("npx 'openapi-typescript\\$V' a.yaml"); eval "\${a[0]}"\n`,
];

describe("scriptFindings on data whose uses are not proven safe", () => {
  it.for(VARIABLES)("decides %j once", (text) => {
    expect(findings(text)).toBe(1);
  });

  it.for(FILES)("decides %j once", (text) => {
    expect(findings(text)).toBe(1);
  });

  it.for(QUIET)("decides nothing for %j, where bash runs no generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(findings(text)).toBe(0);
  });
});
