import { describe, expect, it } from "vitest";
import {
  type DocumentAliasUse,
  type DocumentPath,
  type DocumentPlace,
  placeBelow,
  TOP_PLACE,
} from "../../src/domain/config-documents.js";
import {
  definitionGroups,
  type PlacedDefinition,
  reachingGroups,
} from "../../src/domain/definition-groups.js";

const placeOf = (path: DocumentPath): DocumentPlace =>
  path.reduce<DocumentPlace>(placeBelow, TOP_PLACE);

/** A definition named by its path, reaching `scope`, written at `start`. */
const definition = (
  path: DocumentPath,
  scope: DocumentPath,
  start: number,
): PlacedDefinition & { name: string } => ({
  path,
  scope,
  start,
  name: path.join("."),
});

/** An alias at `path` whose node `given` gives, written at `start`. */
const link = (path: DocumentPath, given: DocumentPath, start: number): DocumentAliasUse => ({
  kind: "alias",
  path,
  place: placeOf(path),
  anchor: given,
  given,
  start,
  end: start + 1,
});

/** The names of the definitions that reach a value at `path`, in order. */
function reachingNames(
  definitions: readonly (PlacedDefinition & { name: string })[],
  links: readonly DocumentAliasUse[],
  path: DocumentPath,
): string[] {
  const groups = reachingGroups(definitionGroups(definitions, links), placeOf(path));
  return groups.flatMap((group) => group.definitions.map((found) => found.name));
}

const STEP_ENV = definition(["steps", 0, "env", "GEN"], ["steps", 0], 10);

describe("definitionGroups and reachingGroups", () => {
  it("reachingGroups gives the definitions of each scope a path is in", () => {
    const file = definition(["env", "A"], [], 0);

    expect(reachingNames([file, STEP_ENV], [], ["steps", 0, "run"])).toEqual([
      "env.A",
      "steps.0.env.GEN",
    ]);
    expect(reachingNames([file, STEP_ENV], [], ["steps", 1, "run"])).toEqual(["env.A"]);
  });

  it("reachingGroups gives a later step the definitions of an aliased env map", () => {
    const links = [link(["steps", 1, "env"], ["steps", 0, "env"], 20)];

    expect(reachingNames([STEP_ENV], links, ["steps", 1, "run"])).toEqual(["steps.0.env.GEN"]);
  });

  it("reachingGroups keeps the list items inside an aliased node apart", () => {
    const inner = definition(["x", "steps", 1, "env", "B"], ["x", "steps", 1], 5);
    const links = [link(["jobs", "b"], ["x"], 30)];

    expect(reachingNames([inner], links, ["jobs", "b", "steps", 1, "run"])).toEqual([
      "x.steps.1.env.B",
    ]);
    expect(reachingNames([inner], links, ["jobs", "b", "steps", 0, "run"])).toEqual([]);
  });

  it("definitionGroups adds the groups of one place once for the links of one scope", () => {
    const merged = definition([".d", "variables", "GEN"], [], 0);
    const links = [1, 2, 3].map((job) => link([`job${job}`, "<<"], [".d"], job * 10));

    const groups = definitionGroups([merged], links).alongPlace(TOP_PLACE);

    expect(groups.map((group) => group.position)).toEqual([0, 10]);
  });

  it("reachingGroups orders the groups as the text gives them", () => {
    const own = definition(["steps", 1, "env", "GEN"], ["steps", 1], 40);
    const links = [link(["steps", 1, "<<"], ["steps", 0], 30)];

    expect(reachingNames([STEP_ENV, own], links, ["steps", 1, "run"])).toEqual([
      "steps.0.env.GEN",
      "steps.1.env.GEN",
    ]);
  });
});
