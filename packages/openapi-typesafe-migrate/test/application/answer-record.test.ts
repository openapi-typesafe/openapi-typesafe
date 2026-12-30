import { describe, expect, it } from "vitest";
import {
  type CallingFile,
  GUESSED_FOLDER_FILES,
  HIDDEN_WORD_FILES,
  ONE_LINE_FILES,
  OPEN_FOLDER_FILES,
  OTHER_COMMAND_FILES,
  WEB_FOLDER_FILES,
} from "../support/answer-record-cases.js";
import { migratedMakefile } from "../support/gnu-make.js";

/**
 * The answer record of the net (docs/architecture/migrate-call-graph.md, "The answer record"): a
 * call with an old flag is answered only where a reader saw it reach the body with that flag.
 */

const manifest = (...names: readonly string[]): string => {
  const scripts = names.map((name) => [name, "openapi-typescript a.yaml -o a.ts"]);
  return `${JSON.stringify({ scripts: Object.fromEntries(scripts) }, null, 2)}\n`;
};
const NEW_NAME = "openapi-typesafe a.yaml";
const ROOT = "package.json";
const WEB = "web/package.json";

/** Which manifests got the new name, and whether a step names a line of the calling file. */
async function outcome(manifests: Record<string, string>, { path, text }: CallingFile) {
  const result = await migratedMakefile({ ...manifests, [path]: text }, {});
  const isRenamed = (file: string) => result.files[file]?.includes(NEW_NAME) === true;
  const steps = result.allSteps.filter(
    (one) => "location" in one && one.location.startsWith(`${path}:`),
  );
  return { root: isRenamed(ROOT), web: isRenamed(WEB), steps: steps.length };
}

describe("migrateProject and a call that starts in another folder", () => {
  for (const file of [...WEB_FOLDER_FILES, ...OPEN_FOLDER_FILES]) {
    it(`migrateProject finds the script of the folder: ${file.name}`, async () => {
      const found = await outcome({ [ROOT]: manifest(), [WEB]: manifest("gen") }, file);

      expect(found.steps).toBeGreaterThan(0);
    });
  }

  for (const file of WEB_FOLDER_FILES) {
    it(`migrateProject renames only the script of the root: ${file.name}`, async () => {
      const found = await outcome({ [ROOT]: manifest("gen"), [WEB]: manifest("gen") }, file);

      expect(found).toMatchObject({ root: true, web: false });
      expect(found.steps).toBeGreaterThan(0);
    });
  }

  for (const file of GUESSED_FOLDER_FILES) {
    it(`migrateProject takes a folder without the script for a wrong guess: ${file.name}`, async () => {
      const found = await outcome({ [ROOT]: manifest(), [WEB]: manifest("gen") }, file);

      expect(found.steps).toBeGreaterThan(0);
    });
  }

  it("migrateProject gives no step to a script that another package has and that is no generator", async () => {
    const web = JSON.stringify({ scripts: { gen: "openapi-typescript a.yaml", test: "vitest" } });
    const call = {
      name: "a test",
      path: ".gitlab-ci.yml",
      text: "a:\n  script: npm run test -- -it\n",
    };

    const found = await outcome({ [ROOT]: manifest(), [WEB]: web }, call);

    expect(found).toEqual({ root: false, web: true, steps: 0 });
  });

  for (const call of ['npm run "gen:$KIND" -- -it', 'npx run-s "gen:* -- -it"']) {
    it(`migrateProject takes a folder without a script of the pattern for a wrong guess: ${call}`, async () => {
      const text = `a:\n  script:\n    - cd web\n    - ${call}\n`;
      const file = { name: "a pattern", path: ".gitlab-ci.yml", text };

      const found = await outcome({ [ROOT]: manifest("lint"), [WEB]: manifest("gen:a") }, file);

      expect(found.steps).toBeGreaterThan(0);
    });
  }

  it("migrateProject finds the other names of a restart in the folder that has them", async () => {
    const root = JSON.stringify({ scripts: { start: "openapi-typescript a.yaml" } });
    const web = JSON.stringify({ scripts: { restart: "echo" } });
    const call = {
      name: "a restart",
      path: ".gitlab-ci.yml",
      text: "a:\n  script: npm restart -- -it\n",
    };

    const found = await outcome({ [ROOT]: root, [WEB]: web }, call);

    expect(found.steps).toBeGreaterThan(0);
  });

  for (const file of OPEN_FOLDER_FILES) {
    it(`migrateProject keeps each script that may run: ${file.name}`, async () => {
      const found = await outcome({ [ROOT]: manifest("gen"), [WEB]: manifest("gen") }, file);

      expect(found).toMatchObject({ root: false, web: false });
      expect(found.steps).toBeGreaterThan(0);
    });
  }
});

describe("migrateProject and words that a reader sees in part", () => {
  const SCRIPT_FILE = 'npx openapi-typescript a.yaml "$@"\n';

  for (const file of HIDDEN_WORD_FILES) {
    it(`migrateProject gives a step for a package script: ${file.name}`, async () => {
      const found = await outcome({ [ROOT]: manifest("gen") }, file);

      expect(found.steps).toBeGreaterThan(0);
    });

    it(`migrateProject gives a step for a script file: ${file.name}`, async () => {
      const text = file.text
        .replace(/"npm",\s*"run",\s*"gen",\s*"--"/, '"bash", "gen.sh"')
        .replace(/"npm", \[\s*"run",\s*"gen",\s*"--"/, '"bash", ["gen.sh"')
        .replace("npm run gen --", "bash gen.sh")
        .replace(/\[\s*"run",\s*"gen",\s*"--"/, '["bash", "gen.sh"');
      const found = await outcome({ [ROOT]: manifest(), "gen.sh": SCRIPT_FILE }, { ...file, text });

      expect(found.steps).toBeGreaterThan(0);
    });
  }
});

describe("migrateProject and an old flag that another command gets", () => {
  for (const file of OTHER_COMMAND_FILES) {
    it(`migrateProject gives no step: ${file.name}`, async () => {
      const found = await outcome({ [ROOT]: manifest("api", "gen") }, file);

      expect(found).toMatchObject({ root: true, steps: 0 });
    });
  }
});

describe("migrateProject and two calls on one line", () => {
  for (const file of ONE_LINE_FILES) {
    it(`migrateProject answers for the read call alone: ${file.name}`, async () => {
      const found = await outcome({ [ROOT]: manifest("lint", "gen") }, file);

      expect(found.steps).toBeGreaterThan(0);
    });
  }

  it("migrateProject finds an unread call of a manifest on one line", async () => {
    const scripts = { gen: "openapi-typescript a.yaml", say: "echo gen -it" };
    const text = JSON.stringify({ scripts, notes: { a: "pnpm gen -it" } });

    const { allSteps } = await migratedMakefile({ [ROOT]: text }, {});

    expect(allSteps).not.toEqual([]);
  });

  it("migrateProject takes no key of a manifest on one line for a call", async () => {
    const scripts = { gen: "openapi-typescript a.yaml", say: "echo gen -it" };

    const { files, allSteps } = await migratedMakefile({ [ROOT]: JSON.stringify({ scripts }) }, {});

    expect(files[ROOT]).toContain(NEW_NAME);
    expect(allSteps).toEqual([]);
  });

  it("migrateProject finds the place of a command after escapes", async () => {
    const scripts = { gen: "openapi-typescript a.yaml", say: 'echo "a" "b" "c" "d" "e" gen -it' };
    const text = JSON.stringify({ scripts }, null, 2);

    const { files, allSteps } = await migratedMakefile({ [ROOT]: text }, {});

    expect(files[ROOT]).toContain(NEW_NAME);
    expect(allSteps).toEqual([]);
  });
});

describe("migrateProject and a flag that the callee drops", () => {
  for (const [name, text] of [
    ["one word", 'f() { npx openapi-typescript "$1"; }\nf a.yaml -it\n'],
    [
      "five words",
      'f() { npx openapi-typescript "$1" "$2" "$3" "$4" "$5"; }\nf a.yaml -o b.ts --enum x -it\n',
    ],
    ["words after a shift", 'f() { shift 2; npx openapi-typescript "$@"; }\nf -it x a.yaml -it\n'],
  ] as const) {
    it(`migrateProject renames and gives no step: ${name}`, async () => {
      const files = { [ROOT]: manifest(), "gen.sh": text };

      const result = await migratedMakefile(files, {});

      expect(result.files["gen.sh"]).toContain("npx openapi-typesafe");
      expect(result.allSteps).toEqual([]);
    });
  }
});
