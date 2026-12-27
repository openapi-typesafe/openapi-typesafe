import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 7 of ADR-048 step 2: the second-shell model in two layers. Text
 * that reaches a shell the tool knows (a pipe into a shell, `source /dev/stdin`, `. <(…)`,
 * eval, `sh -c`) is read exactly; past a filter (`sed`, `rev`) it is unread. Any other data
 * that may run (`xargs sh -c`, `mapfile < <(…)`, a file run later, a function's output) is
 * read as a script, and a command in it that runs an old package gets a step. Prose and docs
 * (cases32, cases72) are decided as before. bash 5 runs each case with the stubs of
 * oracle-bin.ts.
 */

/** Whether the tool renames or reports anything in a shell script. */
function isDecided(text: string): boolean {
  const found = scriptFindings(text, String);
  return found.edits.length > 0 || found.manualSteps.length > 0;
}

/** Texts where bash runs the generator: the tool decides each. */
const RUN = [
  "echo npx 'openapi-typescript$V' a.yaml -it | xargs -I{} sh -c '{}'\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | source /dev/stdin\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | . /dev/stdin\n",
  ". <(echo npx 'openapi-typescript$V' a.yaml -it)\n",
  "source <(echo npx 'openapi-typescript$V' a.yaml -it)\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | bash /dev/stdin\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | exec sh\n",
  "exec sh <<< \"$(echo npx 'openapi-typescript$V' a.yaml -it)\"\n",
  "command eval \"$(echo npx 'openapi-typescript$V' a.yaml -it)\"\n",
  "builtin eval \"$(echo npx 'openapi-typescript$V' a.yaml -it)\"\n",
  "trap \"$(echo npx 'openapi-typescript$V' a.yaml -it)\" EXIT\n",
  "trap 'npx openapi-typescript$V a.yaml -it' EXIT\n",
  "x=$(echo npx 'openapi-typescript$V' a.yaml -it); trap \"$x\" EXIT\n",
  "x='$(npx openapi-typescript a.yaml -it)'; echo \"$\u007Bx@P}\"\n",
  "mapfile -t L < <(echo npx 'openapi-typescript$V' a.yaml -it); eval \"$\u007BL[0]}\"\n",
  'readarray -t L <<< "$(echo npx \'openapi-typescript$V\' a.yaml -it)"; eval "$\u007BL[@]}"\n',
  "read -r L < <(echo npx 'openapi-typescript$V' a.yaml -it); eval \"$L\"\n",
  "coproc sh; echo npx 'openapi-typescript$V' a.yaml -it >&\"$\u007BCOPROC[1]}\"; exec {COPROC[1]}>&-; wait\n",
  "echo npx 'openapi-typescript$V' a.yaml -it > >(sh); wait\n",
  "cat > t.sh <<'EOF'\nnpx openapi-typescript$V a.yaml -it\nEOF\nsh t.sh\n",
  "cat > t.sh <<'EOF'\nnpx openapi-typescript$V a.yaml -it\nEOF\ncat t.sh | sh\n",
  "cat > t.sh <<'EOF'\nnpx openapi-typescript$V a.yaml -it\nEOF\neval \"$(cat t.sh)\"\n",
  "echo npx 'openapi-typescript$V' a.yaml -it > t.sh; sh t.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it > t.sh; . ./t.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | rev | rev | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | sed 's/x/x/' | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | tr a a | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | grep . | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | head -1 | sh\n",
  "eval \"$(echo npx 'openapi-typescript$V' a.yaml -it | sed 's/x/x/')\"\n",
  "echo npx | sed 's/$/ openapi-typescript$V a.yaml -it/' | sh\n",
  'a=$(echo npx \'openapi-typescript$V\'); b=$a; c="$b a.yaml -it"; eval "$c"\n',
  'a=$(echo npx \'openapi-typescript$V\' a.yaml -it); b=$(echo "$a"); eval "$b"\n',
  "a=$(echo npx 'openapi-typescript$V' a.yaml -it); echo \"$a\" | sh\n",
  "a=$(echo npx 'openapi-typescript$V' a.yaml -it); sh <<< \"$a\"\n",
  "a=$(echo npx 'openapi-typescript$V' a.yaml -it); bash -c \"$a\"\n",
  "export a=$(echo npx 'openapi-typescript$V' a.yaml -it); eval \"$a\"\n",
  "declare a=$(echo npx 'openapi-typescript$V' a.yaml -it); eval \"$a\"\n",
  "local_f() { local a; a=$(echo npx 'openapi-typescript$V' a.yaml -it); eval \"$a\"; }; local_f\n",
  "say() { echo \"$@\"; }; say npx 'openapi-typescript$V' a.yaml -it | sh\n",
  'say() { echo "$@"; }; eval "$(say npx \'openapi-typescript$V\' a.yaml -it)"\n',
  "say() { printf '%s ' \"$@\"; }; say npx 'openapi-typescript$V' a.yaml -it | bash\n",
  "say() { echo npx 'openapi-typescript$V' a.yaml -it; }; say | sh\n",
  "say() { echo npx 'openapi-typescript$V' a.yaml -it; }; eval \"$(say)\"\n",
  "run() { sh; }; echo npx 'openapi-typescript$V' a.yaml -it | run\n",
  'run() { eval "$1"; }; run "$(echo npx \'openapi-typescript$V\' a.yaml -it)"\n',
  "{ echo npx 'openapi-typescript$V' a.yaml -it; } | sh\n",
  "(echo npx 'openapi-typescript$V' a.yaml -it) | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | tee /dev/null | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | sudo sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | env sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | sudo -u root sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | env -i PATH=\"$PATH\" sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | nice sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | timeout 5 sh\n",
  "/bin/echo npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "eval \"$(echo npx 'openapi-typescript$V' a.yaml -it | cat)\"\n",
  "eval \"`echo npx 'openapi-typescript$V' a.yaml -it`\"\n",
  "sh <<< \"$(echo npx 'openapi-typescript$V' a.yaml -it)\"\n",
  "sh < <(echo npx 'openapi-typescript$V' a.yaml -it)\n",
  "printf -v x '%s ' npx 'openapi-typescript$V' a.yaml -it; eval \"$x\"\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | sh -s -- x\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | sh -c 'cat | sh'\n",
  "sh -c \"$(echo npx 'openapi-typescript$V' a.yaml -it)\" &\n",
  "eval \"$(cat <<EOF\n$(echo npx 'openapi-typescript$V' a.yaml -it)\nEOF\n)\"\n",
  "eval \"$(echo npx 'openapi-typescript$V' a.yaml -it)\" 2>/dev/null || true\n",
  "if eval \"$(echo npx 'openapi-typescript$V' a.yaml -it)\"; then :; fi\n",
  'pnpm exec "openapi-typescript" a.yaml -it; echo "it\'s"\n',
  'echo "it\'s"; npx "openapi-typescript$V" a.yaml -it\n',
  'npx "openapi-typescript$V" a.yaml -it # "it\'s"\n',
  'x="it\'s"; npx openapi-typescript"$V" a.yaml -it\n',
];

/** Texts where bash runs no generator, and the tool decides nothing. */
const STILL = [
  // Text written to the terminal or a file that nothing runs is no data (round 8).
  'echo "Run: npx openapi-typescript\\$V a.yaml" >> README.md\n',
  "echo 'Install openapi-typescript$V first' | tee -a notes.txt\n",
  "printf '%s\\n' 'npx openapi-typescript$V a.yaml' > docs.txt\n",
  "eval \"$(ssh-agent -s)\"\necho 'openapi-typescript$V is deprecated'\n",
  "echo \"npx 'openapi-typescript\\$V' a.yaml -it\" | xargs -0 sh -c\n",
  'a=npx; b="$a \'openapi-typescript\\$V\'"; c="$b a.yaml -it"; eval "$c"\n',
  "x=$(echo npx 'openapi-typescript$V' a.yaml -it) eval \"\\$x\"\n",
  "eval $(echo npx \\'openapi-typescript\\$V\\' a.yaml -it)\n",
  "pnpm exec \"$V''/openapi-fetch`v`\" a.yaml -it\n",
  "pnpm exec \"$V''/openapi-fetch\" a.yaml -it\n",
  'pnpm exec "$V\'/openapi-fetch" a.yaml -it\n',
  'pnpm exec "./node_modules/.bin/\'openapi-typescript" a.yaml -it\n',
  'npx "openapi-typescript\'$V" a.yaml -it\n',
  "npx \"'openapi-typescript'\" a.yaml -it\n",
  "npx \"$V''\"openapi-typescript a.yaml -it\n",
  "echo 'See https://github.com/openapi-ts/openapi-typescript for docs'\n",
  "echo 'openapi-typescript$V' | grep -q openapi\n",
  "echo \"npx 'openapi-typescript\\$V'\" | pbcopy\n",
  "eval \"$(echo export X=1)\"; echo 'openapi-typescript$V'\n",
  "echo '# openapi-typescript$V' | sh\n",
  'echo "curl https://x/openapi-typescript\\$V.tgz" | sh\n',
  "# npx openapi-typescript a.yaml -it\n",
  "npx openapi-typesafe a.yaml # was openapi-typescript\n",
  "sed -i 's/openapi-typescript/openapi-typesafe/' package.json\n",
  "cat <<EOF\nGenerated by openapi-typescript\nEOF\n",
  "cat <<'EOF' > README.md\nnpx openapi-typescript a.yaml\nEOF\n",
  "echo )\n# npx openapi-typescript a.yaml\n",
  "echo )\nopenapi-typescript-codegen a.yaml\n",
  "echo )\nnpx @hey-api/openapi-ts a.yaml\n",
  'echo )\necho "see https://openapi-ts.dev/openapi-typescript/x"\n',
  "echo )\nexport X=/opt/openapi-typescript-helpers/bin\n",
  "npx openapi-typescript-codegen a.yaml\n",
  "npx @openapi-typescript/x a.yaml\n",
  "node scripts/openapi-typescript.js\n",
  // Prose a writer prints and a search pattern are no command places (round 21).
  'echo "use openapi-typescript here"\n',
  'echo "run npx openapi-typescript to generate"\n',
  "echo 'npx openapi-typescript a.yaml'\n",
  "printf '%s\\n' \"openapi-typescript is old\"\n",
  "grep openapi-typescript package.json\n",
  'grep -r "openapi-typescript" src\n',
  "grep -rn 'openapi-typescript a.yaml' docs\n",
  'echo "openapi-typescript $(date)"\n',
  'echo )\necho "use openapi-typescript here"\n',
  "echo )\ngrep openapi-typescript package.json\n",
  "echo )\necho openapi-typescript-helpers\n",
  'git commit -m "chore: drop openapi-typescript"\n',
];

/**
 * Texts where bash runs no generator, but the tool decides: an old package named as an argument
 * of a program that may run it (rc.16 decides it too), an unread producer, data given to a program that ignores
 * it (`eval <<<`), an alias bash does not expand in a script, an unclosed quote.
 */
const DECIDED = [
  "eval <<< \"$(echo npx 'openapi-typescript$V' a.yaml -it)\"\n",
  "alias say='echo'; say npx 'openapi-typescript$V' a.yaml -it | sh\n",
  'pnpm exec "$V/openapi-fetch" a.yaml -it\n',
  "pnpm exec \"$V''\"/openapi-typescript a.yaml -it\n",
  "msg=$(echo 'openapi-typescript$V moved to openapi-typesafe'); echo \"$msg\"\n",
  "echo 'npx openapi-typescript$V' | sh -c 'cat > cmd.txt'\n",
  "echo 'echo openapi-typescript$V' | sh\n",
  "eval \"$(printf 'export URL=https://x/openapi-typescript$V\\n')\"\n",
  'rg "openapi-typescript|openapi-fetch" .\n',
  "npm uninstall openapi-typescript\n",
  "npm ls openapi-typescript\n",
  'log "openapi-typescript done"\n',
  'MSG="generated by openapi-typescript"\n',
  '"npx openapi-typescript-helpers x"\n',
  '"echo openapi-typescript" a\n',
  '"my openapi-typescript wrapper" a.yaml\n',
  '"./bin/run openapi-typescript" a.yaml\n',
  '"$TOOL openapi-typescript" a.yaml\n',
  "npx openapi-typescript-helpers a.yaml\n",
  "node -e \"console.log('openapi-typescript')\"\n",
  "python3 -c \"print('openapi-typescript-helpers')\"\n",
  "node -e \"require('openapi-fetch-mock')\"\n",
];

/** Old gaps: text that a decoder writes (`base64 -d`, `xxd -r`) names nothing the tool reads. */
const GAPS = [
  "echo bnB4IG9wZW5hcGktdHlwZXNjcmlwdCBhLnlhbWwgLWl0 | base64 -d | sh\n",
  "echo 6e7078206f70656e6170692d74797065736372697074 | xxd -r -p | sh\n",
];

describe("scriptFindings on data that may reach a second shell", () => {
  it.for(RUN)("decides %j, where bash runs the generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(true);
    expect(isDecided(text)).toBe(true);
  });

  it.for(STILL)("decides nothing for %j, where bash runs no generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(isDecided(text)).toBe(false);
  });

  it.for(DECIDED)("decides %j, which bash does not run", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(isDecided(text)).toBe(true);
  });

  it.for(GAPS)("still misses %j, which bash runs", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(true);
    expect(isDecided(text)).toBe(false);
  });
});
