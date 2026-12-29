import { describe, expect, it } from "vitest";
import { JustModules } from "../../src/domain/just-modules.js";
import { JustSource } from "../../src/domain/just-source.js";

const pathsOf = (source: JustSource | undefined) => source?.parts.map(({ path }) => path);

describe("JustModules", () => {
  it("sourceOf joins a file and its imports, the root last", () => {
    const modules = new JustModules(
      new Map([
        ["justfile", "import 'a.just'\nimport? \"lib/b.just\"\n"],
        ["a.just", "import 'lib/b.just'\n"],
        ["lib/b.just", "import '../justfile'\n"],
        ["other/justfile", "x:\n"],
      ]),
    );

    expect(pathsOf(modules.sourceOf("a.just"))?.sort()).toEqual([
      "a.just",
      "justfile",
      "lib/b.just",
    ]);
    expect(pathsOf(modules.sourceOf("other/justfile"))).toEqual(["other/justfile"]);
    expect(modules.sourceOf("none.just")).toBeUndefined();
    expect(modules.sources.size).toBe(2);
  });

  it("scopeOf a root sees its own imports, and an import every file of its module", () => {
    const modules = new JustModules(
      new Map([
        ["a/justfile", "import '../common.just'\n"],
        ["b/justfile", "import '../common.just'\n"],
        ["common.just", "x:\n"],
      ]),
    );

    expect([...modules.scopeOf("a/justfile")]).toEqual(["a/justfile", "common.just"]);
    expect(modules.scopeOf("common.just").size).toBe(3);
  });

  it.each([
    ["ci.just", "mod ci\n"],
    ["ci/mod.just", "mod ci # tasks\n"],
    ["ci/justfile", "mod? ci\n"],
    ["ci/.justfile", "mod ci\n"],
    ["tools/x.just", "mod ci 'tools/x.just'\n"],
    ["tools/mod.just", 'mod ci "tools"\n'],
  ])("moduleIn finds %s of %j", (path, text) => {
    const modules = new JustModules(
      new Map([
        ["justfile", text],
        [path, "gen:\n"],
      ]),
    );
    const scope = modules.scopeOf("justfile");

    expect(modules.moduleIn(scope, "ci")).toBe(path);
    expect(modules.moduleIn(scope, "other")).toBeUndefined();
    expect(modules.hasModule("ci")).toBe(true);
  });

  it("moduleIn finds no module outside the project", () => {
    const modules = new JustModules(new Map([["justfile", "mod ci '../../x'\nmod no\n"]]));

    expect(modules.moduleIn(modules.scopeOf("justfile"), "ci")).toBeUndefined();
    expect(modules.moduleIn(modules.scopeOf("justfile"), "no")).toBeUndefined();
  });
});

describe("JustSource", () => {
  const source = new JustSource([
    { path: "a.just", text: "f := 'x'\ng := 'y'", isRoot: true },
    { path: "justfile", text: "f := 'z'\nh := f\n", isRoot: true },
  ]);

  it("locate gives the file and the line of an offset", () => {
    expect(source.locate(source.text.indexOf("g :="))).toBe("a.just:2");
    expect(source.locate(source.text.indexOf("h :="))).toBe("justfile:2");
    expect(source.placeOf(source.text.indexOf("h :="))).toEqual({ path: "justfile", at: 9 });
  });

  it("ambiguousNames gives a name that two roots set in different ways", () => {
    const definitions = [
      { name: "f", value: "'x'" },
      { name: "f", value: "'z'" },
      { name: "g", value: "'y'" },
      { name: "g", value: "'y'" },
    ];
    const single = new JustSource([{ path: "justfile", text: "", isRoot: true }]);

    expect([...source.ambiguousNames(definitions)]).toEqual(["f"]);
    expect(single.ambiguousNames(definitions).size).toBe(0);
  });
});
