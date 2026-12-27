import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 8 of ADR-048 step 2: where data goes is read from the AST. A file
 * that a command writes is data that may run only when a later command runs it as a script
 * (`sh F`, `. F`, `./F`, `cat F | sh`); a function's output only when a caller sends it to a
 * program that may run it; an array's values only when eval or `sh -c` expands them. Text that
 * goes to the terminal, to a file no command runs, or to a program that sends it away (`curl`,
 * `gh`, `mail`) is no data. bash 5 runs each case with the stubs of oracle-bin.ts.
 */

/** Whether the tool renames or reports anything in a shell script. */
function isDecided(text: string): boolean {
  const found = scriptFindings(text, String);
  return found.edits.length > 0 || found.manualSteps.length > 0;
}

/** Docs and messages that name an old package: bash runs no generator, and rc.16 decides none. */
const DOCS = [
  'echo "Run: npx openapi-typescript\\$V a.yaml" >> README.md\n',
  'echo "Run: npx openapi-typescript\\$V a.yaml" >> README.md\ngit add README.md\n',
  'echo "npx openapi-typescript\\$V a.yaml" >> README.md\ngit add README.md\n',
  "echo '- switched from openapi-typescript$V to openapi-typesafe' >> CHANGELOG.md\ngit add CHANGELOG.md\n",
  "echo \"npx 'openapi-typescript\\$V' a.yaml\" | tee docs.md\n",
  "echo \"npx 'openapi-typescript\\$V' a.yaml\" | tee -a docs.md >/dev/null\ngit add docs.md\n",
  "cat <<'EOF' > docs.md\nnpx openapi-typescript$V a.yaml -it\nEOF\n",
  "cat <<'EOF' > docs.md\nnpx openapi-typescript$V a.yaml -it\nEOF\ngit add docs.md\n",
  "cat <<'EOF' >> README.md\n## Usage\n\n    npx openapi-typescript$V a.yaml -o out.ts\nEOF\nprettier --write README.md\n",
  'echo "npx openapi-typescript\\$V a.yaml" > f\nrm -f f\n',
  'echo "npx openapi-typescript\\$V a.yaml" > out.txt\necho done > status\n',
  'echo "npx openapi-typescript\\$V a.yaml" > a\n',
  'echo "npx openapi-typescript\\$V a.yaml" > log\nlogger started\n',
  'echo "usage: npx openapi-typescript\\$V a.yaml" >&2\n',
  'echo "hint: npx openapi-typescript\\$V a.yaml" 1>&2\n',
  'echo "npx openapi-typescript\\$V a.yaml"\n',
  "printf 'Try: npx openapi-typescript%s a.yaml\\n' \"$V\"\n",
  'help() { echo "usage: npx openapi-typescript\\$V a.yaml"; }\nhelp\n',
  "help() { cat <<'EOF'\nusage: npx openapi-typescript$V a.yaml\nEOF\n}\nhelp\n",
  'help() { echo "npx openapi-typescript\\$V a.yaml"; }\nhelp\n',
  'msg="npx openapi-typescript\\$V a.yaml"; echo "$msg" > notes.txt; cat notes.txt\n',
  'echo "npx openapi-typescript\\$V a.yaml" > cmd.txt\nwc -l cmd.txt\n',
  'echo "npx openapi-typescript\\$V a.yaml" | mail -s hi a@b\n',
  "echo \"npx openapi-typescript\\$V a.yaml\" | sed 's/x/y/' > docs.md\n",
  'echo "npx openapi-typescript\\$V a.yaml" | grep npx\n',
  'echo "npx openapi-typescript\\$V a.yaml" | gh issue comment 1 --body-file -\n',
  'echo "npx openapi-typescript\\$V a.yaml" | curl -d @- https://example.com\n',
  'echo "npx openapi-typescript\\$V a.yaml" >> "$GITHUB_STEP_SUMMARY"\n',
  'echo "cmd=npx openapi-typescript\\$V a.yaml" >> "$GITHUB_OUTPUT"\n',
  "echo Run: npx openapi-typescript\\$V a.yaml >> README.md\ngit add README.md\n",
  "echo npx openapi-typescript\\$V a.yaml >> README.md\ngit add README.md\n",
  "echo npx 'openapi-typescript$V' a.yaml > log\nlogger started\n",
  "echo npx 'openapi-typescript$V' a.yaml > a\n",
  "echo npx 'openapi-typescript$V' a.yaml > f\nrm -f f\n",
  "echo npx 'openapi-typescript$V' a.yaml > cmd.txt\nwc -l cmd.txt\n",
  "echo npx 'openapi-typescript$V' a.yaml | gh issue comment 1 --body-file -\n",
  "echo npx 'openapi-typescript$V' a.yaml | curl -d @- https://example.com\n",
  "help() { echo npx 'openapi-typescript$V' a.yaml; }\nhelp\n",
  "usage() { echo usage: npx 'openapi-typescript$V' a.yaml; }\nusage\n",
  "printf '%s\\n' npx 'openapi-typescript$V' > docs.md\ngit add docs.md\n",
  "echo npx 'openapi-typescript$V' a.yaml | tee -a docs.md\ngit add docs.md\n",
  "echo npx 'openapi-typescript$V' a.yaml\n",
  "echo npx 'openapi-typescript$V' a.yaml >&2\n",
  "echo npx 'openapi-typescript$V' a.yaml > out.txt\necho done\n",
  "echo npx 'openapi-typescript$V' > s\necho \"status: ok\"\n",
  "cat <<EOF > docs.md\nRun npx openapi-typescript\\$V a.yaml\nEOF\ngit add docs.md\n",
  "cat <<EOF > docs.md\nnpx openapi-typescript\\$V a.yaml\nEOF\ngit add docs.md\n",
  "cat >> CHANGELOG.md <<'EOF'\n- npx openapi-typescript$V is now openapi-typesafe\nEOF\ngit add CHANGELOG.md\n",
  // A command line held in a variable that nothing evaluates: no second shell expands its `$`.
  `msg='npx "openapi-typescript$V" a.yaml'; echo "$msg"\n`,
  `msg='eval "npx openapi-typescript\\$V a.yaml"'; echo "$msg"\n`,
];

/** Texts where bash runs the generator: rc.16 decides each too (the round 8 regressions). */
const RUN = [
  `a=(npx 'openapi-typescript$V' a.yaml -it); eval "\${a[*]}"\n`,
  `a=(npx 'openapi-typescript$V' a.yaml -it); eval "\${a[@]}"\n`,
  // The first shell expands an array's list as it assigns it.
  `A=(npx openapi-typescript$V a.yaml -it); "\${A[@]}"\n`,
  `A=(npx openapi-typescript$(V) a.yaml -it); "\${A[@]}"\n`,
  `msg='eval "npx openapi-typescript\\$V a.yaml"'; eval "$msg"\n`,
  "echo npx 'openapi-typescript$V' a.yaml -it | cat gen.sh - | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | cat - gen.sh | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | cat /dev/stdin | sh\n",
  "while read -r l; do sh -c \"$l\"; done < <(echo npx 'openapi-typescript$V' a.yaml -it)\n",
  "tee gen.sh <<'EOF' >/dev/null\nnpx openapi-typescript$V a.yaml -it\nEOF\nsh gen.sh\n",
  "cat > gen.sh <<'EOF'\nnpx openapi-typescript$V a.yaml -it\nEOF\nsh gen.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it > gen.sh; . ./gen.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it > gen.sh; cat gen.sh | sh\n",
  "gen() { echo npx 'openapi-typescript$V' a.yaml -it; }\ngen | sh\n",
  "gen() { echo npx 'openapi-typescript$V' a.yaml -it; }\neval \"$(gen)\"\n",
];

/** Old gaps, where rc.16 is silent too: a pattern substitution writes the name. */
const GAPS = [`x='npx XX a.yaml -it'; eval "\${x//XX/openapi-typescript\\$V}"\n`];

describe("scriptFindings on where data goes, read from the AST", () => {
  it.for(DOCS)("decides nothing for %j, where bash runs no generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(false);
    expect(isDecided(text)).toBe(false);
  });

  it.for(RUN)("decides %j, where bash runs the generator", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(true);
    expect(isDecided(text)).toBe(true);
  });

  it.for(GAPS)("still misses %j, which bash runs", (text, context) => {
    expect(secondShellRunsGenerator(bash5For(context), text)).toBe(true);
    expect(isDecided(text)).toBe(false);
  });

  it.for([
    'echo "npx openapi-typescript$V a.yaml" | run\n',
    'echo "npx openapi-typescript$V a.yaml" > t.sh; sh t.sh\n',
  ])("steps once on the data word of %j, which a writer gives a shell", (text) => {
    // A writer's text is no command line (round 21): the data model steps on its whole word.
    expect(scriptFindings(text, String).manualSteps).toEqual([
      { kind: "old-name-in-command", location: "5", word: '"npx openapi-typescript$V a.yaml"' },
    ]);
  });
});

describe("scriptFindings on text appended to a variable", () => {
  it.for([
    'H=npx\nH+=""\n',
    "H=npx\nH+=''\n",
    'H=npx\nH+=" "\n',
    'H=npx\nH+=";"\n',
    'H=npx\nH+="#x"\n',
  ])("decides nothing for %j, whose appended text holds no word", (text) => {
    expect(isDecided(text)).toBe(false);
  });

  it("renames the program of a value that empty text is appended to", () => {
    const text = 'H="npx openapi-typescript"\nH+=""\n$H a.yaml\n';

    expect(scriptFindings(text, String).edits).toEqual([
      { start: 7, end: 25, text: "openapi-typesafe" },
    ]);
  });
});
