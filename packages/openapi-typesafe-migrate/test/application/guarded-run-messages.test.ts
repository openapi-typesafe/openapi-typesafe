import { describe, expect, it } from "vitest";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";

describe("guarded-run-kept messages", () => {
  it("manualStepMessage names the test and the runs kept with it", () => {
    const message = manualStepMessage({
      kind: "guarded-run-kept",
      keptBy: "test",
      location: "gen.sh:2",
      test: "gen.sh:1",
      testWord: "openapi-typescript",
      runs: ["gen.sh:2", "gen.sh:3"],
      flags: ["-it"],
    });

    expect(message).toBe(
      'gen.sh:2: openapi-typescript was kept, because the test at gen.sh:1 ("openapi-typescript") ' +
        "decides whether it runs and names openapi-typescript in a way the tool cannot rename, so " +
        "every run and install of the generator in that body was kept with it " +
        "(gen.sh:2, gen.sh:3): rename them together, and rename -it to --immutable",
    );
  });

  it("manualStepMessage names the kept run of a file test, quoted once", () => {
    const message = manualStepMessage({
      kind: "guarded-run-kept",
      keptBy: "run",
      location: "gen.sh:1",
      test: "gen.sh:4",
      testWord: '"$D/node_modules/.bin/openapi-typescript"',
      runs: ["gen.sh:1"],
    });

    expect(message).toBe(
      'gen.sh:1: openapi-typescript was kept, because the run at gen.sh:4 ("$D/node_modules/.bin/' +
        'openapi-typescript") in the same body was kept, so the file tests of the generator ' +
        "there were kept with it (gen.sh:1): rename them together",
    );
  });
});
