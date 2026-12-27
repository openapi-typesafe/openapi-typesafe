import { describe, expect, it } from "vitest";
import {
  applyIntentionalDifferences,
  intentionalDifferences,
} from "../../src/domain/intentional-differences.ts";
import { withIdentifierRootTypeNames } from "../../src/domain/root-type-names.ts";

const rootType = (name: string, schema: string): string =>
  `export type ${name} = components['schemas']['${schema}'];`;

describe("withIdentifierRootTypeNames", () => {
  it("withIdentifierRootTypeNames with other characters in a name writes _ for each", () => {
    const golden = [
      rootType("SchemaAddress-3", "Address-3"),
      rootType("Schemaaaa.audit-logs", "aaa.audit-logs"),
      rootType("SchemaPet", "Pet"),
      "export type SchemaBox<T> = { value: T };",
    ].join("\n");

    expect(withIdentifierRootTypeNames(golden).split("\n")).toEqual([
      rootType("SchemaAddress_3", "Address-3"),
      rootType("Schemaaaa_audit_logs", "aaa.audit-logs"),
      rootType("SchemaPet", "Pet"),
      "export type SchemaBox<T> = { value: T };",
    ]);
  });

  it("withIdentifierRootTypeNames with a name an earlier schema took numbers the later one", () => {
    const golden = [
      rootType("Schemaaudit-logs", "audit-logs"),
      rootType("Schemaaudit_logs", "audit_logs"),
      rootType("Schemaaudit.logs", "audit.logs"),
    ].join("\n");

    expect(withIdentifierRootTypeNames(golden).split("\n")).toEqual([
      rootType("Schemaaudit_logs", "audit-logs"),
      rootType("Schemaaudit_logs_2", "audit_logs"),
      rootType("Schemaaudit_logs_3", "audit.logs"),
    ]);
  });

  it("withIdentifierRootTypeNames with a schema named like a number skips that number", () => {
    const golden = [
      rootType("Schemaa_b_2", "a_b_2"),
      rootType("Schemaa-b", "a-b"),
      rootType("Schemaa_b", "a_b"),
    ].join("\n");

    expect(withIdentifierRootTypeNames(golden).split("\n")).toEqual([
      rootType("Schemaa_b_2", "a_b_2"),
      rootType("Schemaa_b", "a-b"),
      rootType("Schemaa_b_3", "a_b"),
    ]);
  });

  it("intentionalDifferences lists the rule only where it renamed a type", () => {
    const appliedIds = (golden: string): readonly string[] =>
      applyIntentionalDifferences(
        golden,
        intentionalDifferences(() => []),
      ).appliedIds;

    expect(appliedIds(rootType("Schemaa-b", "a-b"))).toEqual([
      "root-type-name-identifier-characters",
    ]);
    expect(appliedIds(rootType("Schemaa_b", "a_b"))).toEqual([]);
  });
});
