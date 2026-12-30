// Fail when a text of a packed version would be wrong or refused once the version is on npm.
//
// Usage: node scripts/release/check-release-texts.mjs <name> <version> <readme> <notes>
//        pack-release.sh runs it for each package, before anything is published. The checks are in
//        `release-texts.mjs`.
import { readFileSync } from "node:fs";
import { findReleaseTextProblems } from "./release-texts.mjs";

const ARGUMENT_COUNT = 4;

const args = process.argv.slice(2);
if (args.length !== ARGUMENT_COUNT) {
  process.stderr.write("usage: check-release-texts.mjs <name> <version> <readme> <notes>\n");
  process.exit(2);
}
const [name, version, readmePath, notesPath] = args;
const problems = findReleaseTextProblems({
  name,
  version,
  readme: readFileSync(readmePath, "utf8"),
  notes: readFileSync(notesPath, "utf8"),
});
if (problems.length > 0) {
  process.stderr.write(`check-release-texts: ${problems.join("\ncheck-release-texts: ")}\n`);
  process.exit(1);
}
