import { describe, expect, it } from "vitest";
import { bash5For } from "../support/bash-oracle.js";
import { secondShellPrograms } from "../support/second-shell-oracle.js";
import type { FuzzCase } from "../support/shell-fuzz.js";
import { oraclePrograms } from "../support/shell-fuzz-oracle.js";

/**
 * The bash oracles themselves (review round 7 of ADR-048 step 2): a case's state never reaches
 * the oracle's stubs, and the wrappers and second shells run what bash would run.
 */

const GEN = "npx openapi-typescript a.yaml";
const RAN = ["openapi-typescript"];

/** A script fuzz case whose script is `text`. */
const scriptCase = (text: string): FuzzCase => ({
  kind: "script",
  path: "gen.sh",
  text,
  scripts: [text],
  generator: "",
  noise: [],
});

describe("the second-shell oracle", () => {
  it.for([
    // A second shell's state stays in it.
    [`sh -c 'exit 0'; ${GEN}\n`, RAN],
    [`sh -c 'set -e; false'; ${GEN}\n`, RAN],
    [`sh -c 'npx=1; npx() { :; }'; ${GEN}\n`, RAN],
    [`sh -c 'V=x'; npx "openapi-typescript$V"\n`, ["openapi-typescript%V%"]],
    [`sh -c 'sh() { :; }'; echo ${GEN} | sh\n`, RAN],
    // Wrappers run their command; shells read a script file, /dev/stdin, or their input.
    [`echo ${GEN} | sudo -u root sh\n`, RAN],
    [`echo ${GEN} | sudo -iu root sh\n`, RAN],
    [`echo ${GEN} | sudo A=1 sh\n`, RAN],
    [`echo ${GEN} | sudo -s\n`, RAN],
    [`echo ${GEN} | env -C / sh\n`, RAN],
    ["npx -y openapi-typescript a.yaml\n", RAN],
    ["npx --yes openapi-typescript a.yaml\n", RAN],
    ["npx -p openapi-typescript openapi-typescript a.yaml\n", RAN],
    [`echo ${GEN} | awk '{print}' | sh\n`, RAN],
    [`echo ${GEN} | sort | sh\n`, RAN],
    [`echo ${GEN} | tail -n 1 | sh\n`, RAN],
    // `sudo -l` lists what a user may run, and runs none of it.
    [`echo ${GEN} | sudo -l sh\n`, []],
    [`echo ${GEN} | env -i sh\n`, RAN],
    [`echo ${GEN} | env A=1 sh\n`, RAN],
    [`echo ${GEN} | sh /dev/stdin\n`, RAN],
    [`echo ${GEN} | cat /dev/stdin | sh\n`, RAN],
    [`echo ${GEN} | xargs -0 sh -c\n`, RAN],
    [`echo ${GEN} | nice sh\n`, RAN],
    [`echo ${GEN} | timeout 5 sh\n`, RAN],
    [`echo ${GEN} > t.sh; sh t.sh\n`, RAN],
    // A shell that runs other text, or writes its input to a file, runs nothing of it.
    [`echo ${GEN} | sh -c 'cat > cmd.txt'\n`, []],
    [`echo ${GEN} | sh missing.sh\n`, []],
    // A case's own function is what bash runs.
    [`npx() { :; }; ${GEN}\n`, []],
  ] as const)("runs %j as bash does", ([text, programs], context) => {
    expect(secondShellPrograms(bash5For(context), text)).toEqual(programs);
  });
});

describe("the fuzz oracle", () => {
  it.for([
    [`sh -c 'exit 0'; ${GEN}\n`, RAN],
    [`sh -c 'V=x'; npx "openapi-typescript$V"\n`, ["openapi-typescript%pV%"]],
    [`echo ${GEN} | env -i sh\n`, RAN],
    [`sh -c 'npx /opt/bin/$(b)openapi-typescript'\n`, ["/opt/bin/%b%openapi-typescript"]],
    ["openapi-typescript a.yaml\n", ["openapi-typescript"]],
  ] as const)("runs %j as bash does", ([text, programs], context) => {
    const oracle = { bash: bash5For(context), make: undefined };

    expect(oraclePrograms(scriptCase(text), oracle)).toEqual(programs);
  });
});
