import { describe, expect, it } from "vitest";
import generator from "../../../openapi-typesafe/package.json" with { type: "json" };
import { createJsonTextReader } from "../../src/adapters/json-text/json-text.js";
import { manualStepMessage } from "../../src/application/manual-step-messages.js";
import { NO_CATALOG_PLAN } from "../../src/domain/catalog-plan.js";
import { migratePackageManifest } from "../../src/domain/manifest-migration.js";
import { NEEDED_PROGRAMS } from "../../src/domain/older-toolchain.js";

/** A TypeScript or a Node.js in a manifest that openapi-typesafe cannot run with. */

const json = createJsonTextReader();
const GENERATOR = { "openapi-typescript": "^7.0.0" };

const toolchainSteps = (manifest: object) => {
  const text = JSON.stringify(manifest);
  const target = { version: "1.0.0", catalogs: NO_CATALOG_PLAN };
  return migratePackageManifest(text, json.read(text), target).manualSteps.filter(
    ({ kind }) => kind === "older-toolchain",
  );
};
const withTypeScript = (typescript: string) => ({ devDependencies: { ...GENERATOR, typescript } });
const withNode = (node: string) => ({ devDependencies: GENERATOR, engines: { node } });

describe("NEEDED_PROGRAMS", () => {
  it("NEEDED_PROGRAMS holds the versions that the generator's manifest needs", () => {
    const needed = NEEDED_PROGRAMS.map(({ from }) => `>=${from.join(".")}`);

    expect(needed).toEqual([generator.peerDependencies.typescript, generator.engines.node]);
  });
});

describe("migratePackageManifest and older programs", () => {
  it("migratePackageManifest gives one step for a TypeScript and a Node.js that are too old", () => {
    const steps = toolchainSteps({ ...withTypeScript("~5.2.0"), engines: { node: "^20.0.0" } });

    expect(steps.map(manualStepMessage)).toEqual([
      'devDependencies: typescript "~5.2.0" allows no TypeScript 5.4.0 or later, ' +
        'engines: node "^20.0.0" allows no Node.js 22.12.0 or later: openapi-typesafe needs it, ' +
        "so update it first",
    ]);
  });

  it.each([
    withTypeScript("5.3.3"),
    withTypeScript("^4.9.5"),
    withTypeScript(">=4 <5.4"),
    withNode("18.x"),
    withNode("^18 || ^20"),
    withNode("22.11.0"),
  ])("migratePackageManifest gives %j a step", (manifest) => {
    expect(toolchainSteps(manifest)).toHaveLength(1);
  });

  it.each([
    withTypeScript("^5.2.2"),
    withTypeScript("5.4.0"),
    withTypeScript("latest"),
    withTypeScript("catalog:"),
    withNode(">=18"),
    withNode("22"),
    withNode("^20 || ^22"),
    { devDependencies: { ...GENERATOR }, peerDependencies: { typescript: "^4.0.0" } },
    // openapi-typesafe is not installed there.
    { dependencies: { "openapi-fetch": "^0.17.0" }, devDependencies: { typescript: "5.2.0" } },
  ])("migratePackageManifest gives %j no step", (manifest) => {
    expect(toolchainSteps(manifest)).toEqual([]);
  });
});
