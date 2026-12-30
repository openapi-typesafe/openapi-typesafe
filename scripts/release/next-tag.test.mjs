// Run by `lint:release` with the test runner of Node.js: `node --test <this file>`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stableTakesNext } from "./next-tag.mjs";

describe("stableTakesNext", () => {
  it("replaces a release candidate of the same or a lower version", () => {
    assert.equal(stableTakesNext("1.0.0", "1.0.0-rc.19"), true);
    assert.equal(stableTakesNext("1.10.0", "1.9.0-rc.0"), true);
  });

  it("replaces an older stable version and a missing tag", () => {
    assert.equal(stableTakesNext("1.0.1", "1.0.0"), true);
    assert.equal(stableTakesNext("1.0.0", ""), true);
  });

  it("leaves a release candidate of a higher version", () => {
    assert.equal(stableTakesNext("1.5.1", "2.0.0-rc.0"), false);
  });

  it("leaves the tag that is already there", () => {
    assert.equal(stableTakesNext("1.0.0", "1.0.0"), false);
  });

  it("refuses a text that is no version", () => {
    assert.throws(() => stableTakesNext("latest", "1.0.0"), /is no version/);
  });
});
