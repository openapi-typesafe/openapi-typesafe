import { describe, expect, it } from "vitest";
import { aliasUseClass } from "../../src/domain/yaml-alias-classes.js";
import { COMPOSE_FILE, GITLAB_CI_FILE } from "../../src/domain/yaml-environments.js";

// A few classes per file kind keep the reading of aliases linear (ADR-048, review round 5).
describe("aliasUseClass", () => {
  it.each([
    [["job", "script"], "script"],
    [["job", "script", 0], "script"],
    [["job", "variables"], "variables"],
    [["job", "image", "entrypoint"], "entrypoint"],
    [["include"], "root:include"],
    [["include", 0], "root:include"],
    [["job", "<<"], ""],
    [["job", "tags"], ""],
  ])("aliasUseClass gives a GitLab alias at %j the class %j", (path, expected) => {
    expect(aliasUseClass(GITLAB_CI_FILE)(path)).toBe(expected);
  });

  it("aliasUseClass gives a Compose alias of a health check test its own class", () => {
    expect(aliasUseClass(COMPOSE_FILE)(["services", "a", "healthcheck", "test"])).toBe("test");
  });
});
