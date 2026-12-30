// Run by `lint:release` with the test runner of Node.js: `node --test <this file>`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findReleaseTextProblems, MAX_RELEASE_NOTES_LENGTH } from "./release-texts.mjs";

const RELEASE = { name: "pkg", version: "1.0.0", readme: "# pkg\n", notes: "First release.\n" };
const problemsOf = (changes) => findReleaseTextProblems({ ...RELEASE, ...changes });

describe("findReleaseTextProblems", () => {
  it("passes a stable version whose texts are ready", () => {
    assert.deepEqual(problemsOf({}), []);
  });

  it("finds a README of a stable version that speaks of a release candidate", () => {
    for (const line of ["> **Release candidate.** Names can change.", "npm i pkg@^1.0.0-rc"]) {
      const problems = problemsOf({ readme: `# pkg\n\n${line}\n` });
      assert.equal(problems.length, 1, line);
      assert.match(problems[0], /README\.md:3/);
    }
  });

  it("passes a README of a prerelease that speaks of a release candidate", () => {
    assert.deepEqual(problemsOf({ version: "2.0.0-rc.0", readme: "Release candidate." }), []);
  });

  it("finds a changelog section that is empty", () => {
    assert.match(problemsOf({ notes: "\n" })[0], /no text for this version/);
  });

  it("finds a changelog section that is longer than a GitHub release takes", () => {
    assert.deepEqual(problemsOf({ notes: "x".repeat(MAX_RELEASE_NOTES_LENGTH) }), []);
    assert.match(problemsOf({ notes: "x".repeat(MAX_RELEASE_NOTES_LENGTH + 1) })[0], /125001/);
  });
});
