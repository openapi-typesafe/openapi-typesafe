import { describe, expect, it } from "vitest";
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { NO_CATALOG_PLAN } from "../../src/domain/catalog-plan.js";
import { migratePackageManifest } from "../../src/domain/manifest-migration.js";
import { olderPackage } from "../../src/domain/older-packages.js";

/** Dependencies on original packages that are older than the versions the new ones continue. */

const json = createJsonTextReader();

const olderSteps = (manifest: object) => {
  const text = JSON.stringify(manifest);
  const target = { version: "1.0.0", catalogs: NO_CATALOG_PLAN };
  return migratePackageManifest(text, json.read(text), target).manualSteps.filter(
    ({ kind }) => kind === "older-packages",
  );
};

describe("olderPackage", () => {
  it.each([
    ["openapi-typescript", "^6.7.0", "7.0.0"],
    ["openapi-fetch", "^0.13.0", "0.17.0"],
    ["openapi-fetch", "npm:^0.13.0", "0.17.0"],
    ["openapi-react-query", "0.5.3", "0.5.4"],
    // This version is older than 0.5.1.
    ["openapi-react-query", "^1.0.0", "0.5.4"],
    ["openapi-typescript-helpers", "^0.0.15", "0.1.0"],
  ])("olderPackage of %s %s names the version to update to: %s", (name, spec, continued) => {
    expect(olderPackage(name, spec)).toMatchObject({ name, spec, continued });
  });

  it.each([
    ["openapi-typescript", "^7.0.0"],
    ["openapi-typescript", "^6 || ^7"],
    ["openapi-typescript", ">=5"],
    ["openapi-typescript", "latest"],
    ["openapi-fetch", "~0.17.0"],
    ["openapi-react-query", "^0.5.4"],
    ["my-fetch", "^0.1.0"],
    ["my-fetch", "npm:other@^0.1.0"],
    ["my-fetch", "npm:openapi-fetch"],
  ])("olderPackage of %s %s is undefined", (name, spec) => {
    expect(olderPackage(name, spec)).toBeUndefined();
  });

  it("olderPackage reads the package an alias installs", () => {
    const spec = "npm:openapi-fetch@^0.9.0";

    expect(olderPackage("my-fetch", spec)).toMatchObject({ name: "openapi-fetch", spec });
  });

  it.each([
    ["^5.4.0", true],
    ["^6.0.0", false],
    ["^5 || ^6", false],
  ])("olderPackage of openapi-typescript %s took a Prettier config as -c: %s", (spec, isTrue) => {
    expect(olderPackage("openapi-typescript", spec)?.tookPrettierConfig).toBe(isTrue);
  });
});

describe("migratePackageManifest and older packages", () => {
  it("migratePackageManifest gives one step for all older packages of a manifest", () => {
    const steps = olderSteps({
      dependencies: { "openapi-fetch": "^0.13.0", "my-fetch": "npm:openapi-fetch@0.9.0" },
      devDependencies: { "openapi-typescript": "^6.7.0", "openapi-react-query": "^0.5.4" },
      peerDependencies: { "openapi-fetch": "^0.13.0" },
    });

    expect(steps.map(manualStepMessage)).toEqual([
      'openapi-fetch "^0.13.0" is older than 0.17.0, openapi-fetch "npm:openapi-fetch@0.9.0" is ' +
        'older than 0.17.0, openapi-typescript "^6.7.0" is older than 7.0.0: update to that version ' +
        "first and run your type check, or read the changes since your version in the " +
        "openapi-typescript changelogs: the migration brings them all at once",
    ]);
  });

  it.each([
    ["1.0.0", " (1.0.0 was published before 0.5.1): update"],
    ["0.5.3", ": update"],
  ])(
    "migratePackageManifest explains openapi-react-query %s, whose number misleads",
    (spec, end) => {
      const steps = olderSteps({ dependencies: { "openapi-react-query": spec } });

      expect(steps.map(manualStepMessage)[0]).toContain(`"${spec}" is older than 0.5.4${end}`);
    },
  );

  it("migratePackageManifest says what -c named before openapi-typescript 6", () => {
    const steps = olderSteps({ devDependencies: { "openapi-typescript": "^4.0.2" } });

    expect(steps.map(manualStepMessage)[0]).toContain(
      ". Before openapi-typescript 6, -c named the Prettier config; openapi-typesafe reads it as " +
        "the Redocly config, so remove -c from commands that pass a Prettier config",
    );
  });

  it("migratePackageManifest gives no such step for a dependency that keeps its name", () => {
    expect(olderSteps({ dependencies: { "openapi-fetch": "file:../openapi-fetch" } })).toEqual([]);
  });
});
