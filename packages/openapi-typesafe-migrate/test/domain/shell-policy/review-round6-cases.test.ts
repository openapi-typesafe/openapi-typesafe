import { describe, expect, it } from "vitest";
import { scriptFindings } from "../../../src/domain/shell-policy/script-findings.js";
import { bash5For } from "../../support/bash-oracle.js";
import { secondShellRunsGenerator } from "../../support/second-shell-oracle.js";

/**
 * The cases of review round 6 of ADR-048 step 2: text reaches a second shell (a pipe into a
 * shell, through `sudo`, `env`, `tee` and `cat`, a substitution that eval, `sh -c`, `sh <<<`
 * or `sh < <(…)` runs, a variable that eval runs, `printf -v`), written by a producer the tool
 * models (`echo`, `printf` with plain formats) or else unread (escapes, a group, a program it
 * does not know). bash 5 with its own `echo` and `printf` runs each case.
 */

/** Whether the tool renames or reports anything in a shell script. */
function isDecided(text: string): boolean {
  const found = scriptFindings(text, String);
  return found.edits.length > 0 || found.manualSteps.length > 0;
}

/** Texts where bash runs the generator: the tool decides each. */
const RUN = [
  "eval \"$(printf '%b' 'npx\\x20openapi-typescript$V a.yaml -it')\"\n",
  "eval \"$(printf '%b ' npx 'openapi-typescript\\x24V' a.yaml -it)\"\n",
  "printf '%b\\n' 'npx openapi-typescript$V a.yaml -it' | sh\n",
  "printf 'npx %s a.yaml -it\\n' 'openapi-typescript$V' | sh\n",
  "printf 'npx openapi-typescript%s a.yaml -it\\n' '$V' | sh\n",
  "printf '%s %s %s %s\\n' npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "printf '%s %s\\n' npx 'openapi-typescript$V' x 'a.yaml' | sh\n",
  "printf -- '%s ' npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "printf -v x '%s ' npx 'openapi-typescript$V' a.yaml -it; eval \"$x\"\n",
  "printf '%s ' npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "printf '%s\\n' 'npx openapi-typescript$V a.yaml -it' | sh\n",
  "printf '%s' 'npx openapi-typescript$V a.yaml -it' | sh\n",
  "printf '%s' npx ' openapi-typescript$V' ' a.yaml' | sh\n",
  "printf \"%s \" npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "printf %s\\  npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "printf '\\x6epx openapi-typescript$V a.yaml -it' | sh\n",
  "printf '%s\\x20' npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "printf '%5s ' npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "printf '%s ' npx 'openapi-typescript$V' a.yaml -it | bash -s\n",
  "echo -e 'npx\\x20openapi-typescript$V a.yaml -it' | sh\n",
  "echo -e 'npx\\topenapi-typescript$V a.yaml -it' | sh\n",
  "echo -e 'npx openapi-typescript\\x24V a.yaml -it' | sh\n",
  "echo -e npx 'openapi-typescript\\0044V' a.yaml -it | sh\n",
  "echo -ne 'npx openapi-typescript$V a.yaml -it\\n' | sh\n",
  "echo -n npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "echo -E npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "echo -neE npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "echo '-e' 'npx\\x20openapi-typescript$V' | sh\n",
  "shopt -s xpg_echo; echo 'npx\\x20openapi-typescript$V a.yaml -it' | bash\n",
  "shopt -s xpg_echo; eval \"$(echo 'npx\\topenapi-typescript$V a.yaml -it')\"\n",
  "{ echo npx 'openapi-typescript$V' a.yaml -it; } | sh\n",
  "(echo npx 'openapi-typescript$V' a.yaml -it) | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | tee /dev/null | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | sudo sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | env sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | sh -x\n",
  "echo npx 'openapi-typescript$V' a.yaml -it |& sh\n",
  "builtin echo npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "command echo npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "/bin/echo npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "x=$(echo npx 'openapi-typescript$V' a.yaml -it); y=$x; eval \"$y\"\n",
  'x="$(echo npx \'openapi-typescript$V\' a.yaml -it)"; sh -c "$x"\n',
  "eval \"$(echo npx 'openapi-typescript$V' a.yaml -it; echo true)\"\n",
  "eval \"$(true; echo npx 'openapi-typescript$V' a.yaml -it)\"\n",
  "eval \"$(echo npx 'openapi-typescript$V' a.yaml -it | cat)\"\n",
  "eval \"`echo npx 'openapi-typescript$V' a.yaml -it`\"\n",
  "sh -c \"$(echo npx 'openapi-typescript$V' a.yaml -it)\" x\n",
  "sh <<< \"$(echo npx 'openapi-typescript$V' a.yaml -it)\"\n",
  "sh < <(echo npx 'openapi-typescript$V' a.yaml -it)\n",
  "eval \"$(echo npx 'openapi-typescript' a.yaml -it)\"\n",
  "echo npx openapi-typescript a.yaml -it | sh\n",
  'eval "$(cat <<EOF\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n)"\n',
  'sh -c "$(cat <<EOF\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n)"\n',
  "eval \"$(cat <<'EOF'\nnpx openapi-typescript$V a.yaml -it\nEOF\n)\"\n",
  'eval "$(cat <<EOF\nnpx openapi-typescript\\\\$V a.yaml -it\nEOF\n)"\n',
  'eval "$(cat <<EOF\nnpx openapi-typescript\\`true\\` a.yaml -it\nEOF\n)"\n',
  'eval "$(cat <<-EOF\n\tnpx openapi-typescript\\$V a.yaml -it\n\tEOF\n)"\n',
  'eval "$(cat <<EOF\nnpx openapi-typescript a.yaml \\\n -it\nEOF\n)"\n',
  "eval \"$(echo npx 'openapi-typescript$V')\"\n",
  "eval \"$(echo npx 'openapi-typescript$V' a.yaml -it)\"\n",
  "eval \"$(echo 'npx openapi-typescript$V a.yaml -it')\"\n",
  "eval \"$(printf '%s' 'npx openapi-typescript$V a.yaml -it')\"\n",
  "eval \"$(printf 'npx openapi-typescript$V a.yaml -it')\"\n",
  'eval "$(echo "npx openapi-typescript\\$V a.yaml -it")"\n',
  'eval "$(echo npx openapi-typescript\\$V a.yaml -it)"\n',
  "sh -c \"$(echo npx 'openapi-typescript$V' a.yaml -it)\"\n",
  "sh -c \"$(printf '%s' 'npx openapi-typescript$V a.yaml -it')\"\n",
  "eval $(echo npx 'openapi-typescript$V' a.yaml -it)\n",
  'eval "$(echo npx openapi-typescript a.yaml -it)"\n',
  "x=$(echo npx 'openapi-typescript$V' a.yaml -it); eval \"$x\"\n",
  'eval "$(echo npx \\"openapi-typescript\\$V\\" a.yaml -it)"\n',
  "eval \"$(printf '%s ' npx 'openapi-typescript$V' a.yaml -it)\"\n",
  "eval \"$(echo npx 'openapi-typescript$(true)' a.yaml -it)\"\n",
  "bash -c \"$(echo npx 'openapi-typescript$\u007BV}' a.yaml -it)\"\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | bash\n",
  "printf '%s\\n' \"npx openapi-typescript\\$V a.yaml -it\" | sh\n",
  "npx openapi-typescript$V a.yaml -it\n",
  "eval npx 'openapi-typescript$V' a.yaml -it\n",
  "eval \"npx 'openapi-typescript'\\$V a.yaml -it\"\n",
  "echo npx 'openapi-typescript'\\$V a.yaml -it | sh\n",
  'echo npx "openapi-typescript\\$\u007BV}" a.yaml -it | sh\n',
];

/** Texts where bash does not run the generator, and the tool decides nothing. */
const STILL = [
  // eval runs echo, which only prints its words (round 21: a writer's text is no command).
  "eval \"echo npx 'openapi-typescript$V'\"\n",
  "printf '%c' n p x ' ' o | sh\n",
  "eval \"$(cat <<'EOF'\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n)\"\n",
  "sh -c \"$(cat <<'EOF'\nnpx openapi-typescript\\$V a.yaml -it\nEOF\n)\"\n",
  'eval "$(echo npx "\'openapi-typescript\\$V\'" a.yaml -it)"\n',
  "sh <<< \"npx 'openapi-typescript\\$V' a.yaml -it\"\n",
  "npx 'openapi-typescript$V' a.yaml -it\n",
  "echo npx 'openapi-typescript$V' a.yaml -it\n",
];

/**
 * Texts where bash does not run the generator, but the tool gives a step: an unread producer
 * (`printf %q`, an echo option it does not know), a script that only echoes the name, or an
 * unclosed quote. A step is the safe answer there.
 */
const STEP = [
  // Data given to a program that may run it, or through a filter (round 7): a step is safe.
  "echo npx 'openapi-typescript$V' a.yaml -it | sh script.sh\n",
  "echo npx 'openapi-typescript$V' a.yaml -it | sh -sc true\n",
  "y=$(echo npx 'openapi-typescript$V' a.yaml -it | tr a b); eval \"$y\"\n",
  "printf '%q ' npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "echo -- npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "echo -x npx 'openapi-typescript$V' a.yaml -it | sh\n",
  "eval \"$(echo echo npx 'openapi-typescript$V')\"\n",
  'echo )\nnpx "openapi-typescript a.yaml -it\n',
  "echo )\nnpx 'openapi-typescript a.yaml -it\n",
  "echo )\nnpx $'openapi-typescript a.yaml -it\n",
  'echo )\nnpx "openapi-typescript\r\na.yaml\n',
];

const GEN = "npx 'openapi-typescript$V' a.yaml -it";
const UNREAD_ECHO = `/bin/echo ${GEN}`;

/** The edges of the sink: shell options, script files, pass-through commands, redirects. */
const SINK_EDGES = {
  run: [
    `echo ${GEN} | sh -xs arg\n`,
    `sh <<< "\`echo ${GEN}\`"\n`,
    `x=$(${UNREAD_ECHO}); eval "$x"\n`,
    `x=$(${UNREAD_ECHO}); y=$x; eval "$y"\n`,
    `x=$(${UNREAD_ECHO}); eval "\${x}"\n`,
  ],
  still: [
    `echo ${GEN} | cat /dev/null | sh\n`,
    `sh > >(echo ${GEN})\n`,
    "X=$(npx openapi-typescript/x a.yaml -it)\n",
    "X=$(pnpm exec xopenapi-typescript a.yaml -it)\n",
    // Text in a quoted command line runs only where a program runs it: unread text is not read.
    'foo "$(/bin/echo a openapi-typescript.cmd) && b"\n',
  ],
};

/** The edges of the producer: options, escapes, formats that modelled text reads or not. */
const PRODUCER_EDGES = {
  still: [
    "echo -E a openapi-typescript.cmd | sh\n",
    "echo -e -E echo 'openapi-typescript\\x24V' | sh\n",
    "printf -- '%s ' a openapi-typescript.cmd | sh\n",
  ],
  // A file name argument: modelled text reads it in its role (nothing), unread text steps it.
  step: [
    "echo -x a openapi-typescript.cmd | sh\n",
    "printf -x '%s ' a openapi-typescript.cmd | sh\n",
    "printf '%s%s ' a openapi-typescript.cmd | sh\n",
    "printf '%s x' a openapi-typescript.cmd | sh\n",
    'printf "%s $F " a openapi-typescript.cmd | sh\n',
    // A variable that holds a command line is read as one, whether or not anything runs it.
    "X=$(echo openapi-typescript.cmd a)\n",
  ],
};

describe("scriptFindings on text that reaches a second shell", () => {
  it.for([...RUN, ...SINK_EDGES.run])(
    "decides %j, where bash runs the generator",
    (text, context) => {
      const bash = bash5For(context);

      expect(secondShellRunsGenerator(bash, text)).toBe(true);
      expect(isDecided(text)).toBe(true);
    },
  );

  const still = [...STILL, ...SINK_EDGES.still, ...PRODUCER_EDGES.still];
  it.for(still)("decides nothing for %j, where bash runs no generator", (text, context) => {
    const bash = bash5For(context);

    expect(secondShellRunsGenerator(bash, text)).toBe(false);
    expect(isDecided(text)).toBe(false);
  });

  // A shell by its path is a shell; the oracle cannot run a real /bin/sh, which has no stubs.
  it("decides text piped into a shell named by its path", () => {
    expect(isDecided(`echo ${GEN} | /bin/sh\n`)).toBe(true);
  });

  // One step per Source word, naming the whole word as the Source writes it.
  it.for([
    [`eval "$(echo npx 'openapi-typescript' a.yaml -it)"\n`, ["'openapi-typescript'"]],
    ["echo npx 'openapi-typescript'\\$V a.yaml -it | sh\n", ["'openapi-typescript'\\$V"]],
    ["{ echo npx 'openapi-typescript$V' a.yaml; } | sh\n", ["'openapi-typescript$V'"]],
    [
      `x=$(printf '%s ' npx /opt/bin/$(echo b)openapi-fetch"\\$(V)" a.yaml -it); eval "$x"\n`,
      [`/opt/bin/$(echo b)openapi-fetch"\\$(V)"`],
    ],
  ] as const)("names the step words of %j", ([text, words]) => {
    const found = scriptFindings(text, String);

    expect(found.manualSteps.map((step) => ("word" in step ? step.word : ""))).toEqual(words);
  });

  it.for([...STEP, ...PRODUCER_EDGES.step])(
    "gives a step for %j, which the tool does not model",
    (text, context) => {
      const bash = bash5For(context);

      expect(secondShellRunsGenerator(bash, text)).toBe(false);
      expect(isDecided(text)).toBe(true);
    },
  );
});
