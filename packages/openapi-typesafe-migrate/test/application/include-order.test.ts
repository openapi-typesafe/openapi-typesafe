import { describe, expect, it } from "vitest";
import { KEPT_STEP, lines, migrated, use } from "../support/makefile-projects.js";

/**
 * Make reads the files of `include mk/*.mk` in the order of its locale. `docker.mk` and
 * `docker-dev.mk` differ first in `.` and `-`, whose order differs between locales, and so do
 * `a.mk` and `B.mk`.
 */

const GEN_RECIPE = lines("gen:", `\t${use("GEN")} a.yaml -it`);
const MAKEFILE = lines("GEN := npx openapi-typescript", "include mk/*.mk") + GEN_RECIPE;
/** The package and the flags renamed, when the recipe surely runs the generator. */
const RENAMED = MAKEFILE.replace("openapi-typescript", "openapi-typesafe").replace(
  "-it",
  "--immutable",
);

describe("migrateProject and the files of a wildcard whose order depends on make's locale", () => {
  it.each([
    ["set other names", lines("DC := docker compose"), lines("DEV := 1")],
    ["read a name only in a recipe", lines("DC := docker"), lines("up:", `\t${use("DC")} up`)],
    ["have rules for other targets", lines("up:", "\techo up"), lines("down:", "\techo down")],
    [
      "mark their targets phony",
      lines(".PHONY: lint", "lint:", "\teslint ."),
      lines(".PHONY: test", "test:", "\tvitest"),
    ],
    ["read the same name", lines(`A := ${use("X")}`), lines(`B := ${use("X")}`)],
  ])("migrateProject reads files that %s in either order", async (_, docker, dockerDev) => {
    const project = { Makefile: MAKEFILE, "mk/docker.mk": docker, "mk/docker-dev.mk": dockerDev };

    const result = await migrated(project);

    expect(result.files.get("Makefile")).toBe(RENAMED);
    expect(result.stepsOf("Makefile")).toEqual([]);
  });

  it.each([
    ["set one name", lines("GEN := docker compose"), lines("GEN := grep")],
    ["set a name and read it in a value", lines("GEN := grep"), lines(`X := ${use("GEN")}`)],
    ["set a name and test it", lines("GEN := grep"), lines("ifdef GEN", "Y := 1", "endif")],
    ["set a name and call it", lines("F = x"), lines(`X := ${["$(call F", ",1)"].join("")}`)],
    ["have rules for one target", lines("gen:", "\tgrep -it"), lines("gen:", "\techo")],
    ["have double-colon rules for one target", lines("up::", "\tgrep"), lines("up::", "\techo")],
    ["have pattern rules for one target", lines("%.ts:", "\tgrep"), lines("%.ts:", "\techo")],
    ["include a file", lines("include other.mk"), lines("DEV := 1")],
    ["evaluate text", lines(`${["$(eval", " GEN := grep)"].join("")}`), lines("DEV := 1")],
    [
      "evaluate text in a value",
      lines(`X := ${["$(eval", ` ${use("N")} := grep)`].join("")}`),
      lines("DEV := 1"),
    ],
    ["export a name and set it", lines("export GEN"), lines("GEN := grep")],
  ])("migrateProject keeps the name and the flags after files that %s", async (_, docker, dev) => {
    const project = { Makefile: MAKEFILE, "mk/docker.mk": docker, "mk/docker-dev.mk": dev };

    const result = await migrated(project);

    // The recipe may run another program, so it keeps -it, and GEN keeps the old name.
    expect(result.files.get("Makefile")).toBe(MAKEFILE);
    expect(result.stepsOf("Makefile")).toEqual(["old-name-in-command", KEPT_STEP]);
  });

  it("migrateProject keeps the flags after a file that includes one setting a name", async () => {
    // In byte order docker-dev.mk sets the generator and x.mk, through docker.mk, sets grep;
    // another locale reads them the other way.
    const project = {
      Makefile: MAKEFILE,
      "mk/docker.mk": lines("include x.mk"),
      "mk/docker-dev.mk": lines("GEN := npx openapi-typescript"),
      "x.mk": lines("GEN := grep"),
    };

    const result = await migrated(project);

    expect(result.stepsOf("Makefile")).toContain(KEPT_STEP);
  });

  it("migrateProject reads the order of files of other words as written", async () => {
    const text = lines("GEN := grep", "include base.mk mk/*.mk") + GEN_RECIPE;
    const project = {
      Makefile: text,
      "base.mk": lines("GEN := docker compose"),
      "mk/docker.mk": lines("GEN := npx openapi-typescript"),
      "mk/docker-dev.mk": lines("DEV := 1"),
    };

    const result = await migrated(project);

    expect(result.files.get("Makefile")).toBe(text.replace("-it", "--immutable"));
  });

  it("migrateProject reads files that set one name when their order is fixed", async () => {
    const project = {
      Makefile: MAKEFILE,
      "mk/1.mk": lines("GEN := docker compose"),
      "mk/2.mk": lines("GEN := npx openapi-typescript"),
    };

    const result = await migrated(project);

    expect(result.files.get("Makefile")).toBe(RENAMED);
  });
});
