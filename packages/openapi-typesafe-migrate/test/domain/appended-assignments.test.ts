import { describe, expect, it } from "vitest";
import { placedAssignments, shellAppends } from "../../src/domain/appended-assignments.js";
import { NO_VARIABLES } from "../../src/domain/file-variables.js";
import {
  ownParsedCommands,
  PARSED_COMMAND_READER,
} from "../../src/domain/shell-policy/parsed-commands.js";

/** The place of each assignment of a text, by its name. */
const places = (text: string): string[] =>
  placedAssignments(ownParsedCommands(text)).map(
    ({ assignment, place }) => `${assignment.name}:${place ?? "set"}`,
  );

describe("placedAssignments", () => {
  it.for([
    ['H+=" x"\n', ["H:after-outside"]],
    ['H=\nH+=" x"\n', ["H:set", "H:start"]],
    ['H=npx\nH+=" x"\n', ["H:set", "H:after-value"]],
    ['H=npx\nH=\nH+=" x"\n', ["H:set", "H:set", "H:after-value"]],
    ['H=\nH+=""\nH+=" x"\n', ["H:set", "H:start", "H:start"]],
    ['H=\nH+="a"\nH+=" x"\n', ["H:set", "H:start", "H:after-value"]],
    ['G=npx\nH+=" x"\n', ["G:set", "H:after-outside"]],
  ] as const)("places the appends of %j by the earlier values of their name", ([text, want]) => {
    expect(places(text)).toEqual(want);
  });
});

describe("shellAppends", () => {
  it("reads an appended value whose program no variable knows as any program", () => {
    const commands = ownParsedCommands('H=npx\nH+=" -it"\n');

    const found = shellAppends(commands, NO_VARIABLES, PARSED_COMMAND_READER);

    expect(found.appended.map((value) => value.program)).toEqual([
      { written: "$H", program: "generator-or-other" },
    ]);
  });
});
