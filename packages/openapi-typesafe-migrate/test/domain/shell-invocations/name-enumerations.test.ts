import { describe, expect, it } from "vitest";
import { enumeratedNames } from "../../../src/domain/shell-invocations/name-enumerations.js";

const NAMES = new Set(["GEN_CMD", "OTHER"]);
/** `${`, split so that it reads as shell text, not as a template left in a string. */
const OPEN = "$" + "{";

describe("the variables that a list of names or a dump names", () => {
  it.for([
    [`for v in ${OPEN}!GEN_@}; do :; done`, ["GEN_CMD"]],
    [`echo ${OPEN}!G*}`, ["GEN_CMD"]],
    ["compgen -v GEN", ["GEN_CMD"]],
    ['compgen -v "GEN_"', ["GEN_CMD"]],
    ["compgen -v", ["GEN_CMD", "OTHER"]],
    ['compgen -v "$p"', ["GEN_CMD", "OTHER"]],
    ["compgen -A variable O", ["OTHER"]],
    ["compgen -A function G", []],
    ["compgen -A", []],
    ["compgen -c GEN", []],
    ["compgen -v X", []],
    ["set | sh", ["GEN_CMD", "OTHER"]],
    ["declare -p", ["GEN_CMD", "OTHER"]],
    ["(env)", ["GEN_CMD", "OTHER"]],
    ["set -e; export -n X", []],
    ["echo GEN_CMD", []],
  ] as const)("finds that %j names %j", ([source, names]) => {
    expect([...enumeratedNames(source, NAMES, () => true)].sort()).toEqual(names);
  });

  it("names nothing by a list in a place proven safe", () => {
    expect([...enumeratedNames(`echo ${OPEN}!GEN_@}`, NAMES, () => false)]).toEqual([]);
  });
});
