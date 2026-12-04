import { describe, expect, it } from "vitest";
import { useClassAt } from "../../src/domain/config-documents.js";
import { aliasUseClass } from "../../src/domain/yaml-alias-classes.js";
import {
  COMPOSE_FILE,
  DEFAULT_YAML_FILE,
  GITLAB_CI_FILE,
} from "../../src/domain/yaml-environments.js";

// A few classes per file kind keep the reading of aliases linear (ADR-048, review round 5).
describe("aliasUseClass", () => {
  it.each([
    [["job", "script"], "script"],
    [["job", "script", 0], "script"],
    [["job", "variables"], "variables"],
    [["job", "variables", "G"], "variables"],
    [["job", "variables", "G", "value"], "variables"],
    [["job", "variables", "script"], "variables"],
    [["variables", "command"], "variables"],
    [["job", "script", 0, "x"], "script"],
    [["job", "image", "entrypoint", 1], "entrypoint"],
    [["include", 0, "local"], "root:include"],
    [["job", "image", "entrypoint"], "entrypoint"],
    [["include"], "root:include"],
    [["include", 0], "root:include"],
    [["job", "<<"], ""],
    [["job", "tags"], ""],
  ])("aliasUseClass gives a GitLab alias at %j the class %j", (path, expected) => {
    expect(useClassAt(aliasUseClass(GITLAB_CI_FILE), path)).toBe(expected);
  });

  it.each([
    [["jobs", "a", "strategy", "matrix", "tool"], "matrix"],
    [["jobs", "a", "strategy", "matrix", "tool", 0], "matrix"],
    [["jobs", "a", "steps", 0, "env", "G"], "env"],
    [["jobs", "a", "steps", 0, "env", "run"], "env"],
  ])("aliasUseClass gives a workflow alias at %j the class %j", (path, expected) => {
    expect(useClassAt(aliasUseClass(DEFAULT_YAML_FILE), path)).toBe(expected);
  });

  it("aliasUseClass gives a Compose alias of a health check test its own class", () => {
    expect(useClassAt(aliasUseClass(COMPOSE_FILE), ["services", "a", "healthcheck", "test"])).toBe(
      "test",
    );
  });
});
