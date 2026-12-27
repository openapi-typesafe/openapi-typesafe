import { GROWTH_CASES } from "./growth-cases.js";

/**
 * Runs one growth case once at a size, in a child process that work-growth.test.ts starts with a
 * small heap: a run that keeps more than linear memory fails there with an out-of-memory crash.
 *
 * Usage: node <flags> run-case.ts <case name> <size>.
 */
const [name = "", size = ""] = process.argv.slice(2);
const found = GROWTH_CASES[name];
if (found === undefined) {
  throw new Error(`no growth case named ${name}`);
}
await found.run(Number(size));
