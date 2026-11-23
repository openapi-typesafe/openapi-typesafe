import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { TypeScriptIdentityChecker } from "../../src/adapters/typescript-identity-checker.ts";
import type { TypeDifferences } from "../../src/application/ports.ts";

const GOLDEN_PATH = resolve("/compat-harness-test/golden.ts");
const CANDIDATE_PATH = resolve("/compat-harness-test/candidate.ts");

import { useTemporaryDirectory } from "./temporary-directory.ts";

const createDirectory = useTemporaryDirectory();

/**
 * Each test builds a real TypeScript program with the default lib. Alone the first one takes about
 * 2 s; while other suites (or a compat run) use the CPU it took more than vitest's 5 s default. The
 * tests check which types differ, not how fast, so they allow 30 s.
 */
const COMPILER_TEST_TIMEOUT_MS = 30_000;

/** Both files are served from their texts; the paths exist on no disk. */
async function findTypeDifferences(golden: string, candidate: string): Promise<TypeDifferences> {
  return new TypeScriptIdentityChecker().findDifferentTypes(
    { path: GOLDEN_PATH, text: golden },
    { path: CANDIDATE_PATH, text: candidate },
  );
}

/** Every name that is not identical, changed or added, as the older tests expect. */
async function findDifferences(golden: string, candidate: string): Promise<readonly string[]> {
  const { changed, added } = await findTypeDifferences(golden, candidate);
  return [...changed, ...added].sort();
}

describe("TypeScriptIdentityChecker", { timeout: COMPILER_TEST_TIMEOUT_MS }, () => {
  it("findDifferentTypes treats structurally identical declarations as identical", async () => {
    const golden =
      "export interface paths { '/a': { get: components['schemas']['A'] } }\n" +
      "export interface components { schemas: { A: { id: string; tags?: string[] } } }";
    const candidate =
      "export type components = { schemas: { A: { tags?: string[]; id: string } } };\n" +
      "export interface paths { '/a': { get: components['schemas']['A'] } }";

    expect(await findDifferences(golden, candidate)).toEqual([]);
  });

  it("findDifferentTypes catches readonly and any, which mutual assignability misses", async () => {
    const golden = "export interface A { id: string }\nexport type B = { value: string };";
    const candidate = "export interface A { readonly id: string }\nexport type B = { value: any };";

    expect(await findDifferences(golden, candidate)).toEqual(["A", "B"]);
  });

  it("findDifferentTypes reports names exported by only one file", async () => {
    const golden = "export type Kept = string;\nexport type Removed = number;";
    const candidate = "export type Kept = string;\nexport type Added = boolean;";

    expect(await findDifferences(golden, candidate)).toEqual(["Added", "Removed"]);
  });

  it("findDifferentTypes tells changed golden names from names only the candidate adds", async () => {
    const golden = "export type Kept = string;\nexport type Changed = number;";
    const candidate =
      "export type Kept = string;\nexport type Changed = string;\nexport type Kept_2 = string;";

    expect(await findTypeDifferences(golden, candidate)).toEqual({
      changed: ["Changed"],
      added: ["Kept_2"],
    });
  });

  it("findDifferentTypes compares enums and generic types by declaration text", async () => {
    const golden =
      "export enum Color { Red = 'red' }\nexport type Box<T> = { value: T };\n" +
      "export enum Size { S = 's' }";
    const candidate =
      "export enum Color {\n  Red = 'red',\n}\nexport type Box<T> = { value: T[] };\n" +
      "export enum Size { M = 'm' }";

    expect(await findDifferences(golden, candidate)).toEqual(["Box", "Size"]);
  });

  it("findDifferentTypes reports a name that is generic in only one file", async () => {
    const golden = "export type Box<T> = { value: T };";
    const candidate = "export type Box = { value: unknown };";

    expect(await findDifferences(golden, candidate)).toEqual(["Box"]);
  });

  it("findDifferentTypes ignores errors inside the generated files and local declarations", async () => {
    const golden = "export type A = Missing;\nexport const value = 1;\ntype Local = string;";
    const candidate = "export type A = Missing;\nexport const value = 1;";

    expect(await findDifferences(golden, candidate)).toEqual([]);
  });

  it("findDifferentTypes reports an exported value array of other members", async () => {
    const enumText = "export enum E { X = 'x', Y = 'y' }\n";
    const golden = `${enumText}export const eValues: E[] = [E.X, E.Y], other = 1;`;
    const candidate = `${enumText}export const eValues: E[] = [E.X], other = 1;`;

    expect(await findTypeDifferences(golden, candidate)).toEqual({
      changed: ["eValues", "other"],
      added: [],
    });
  });

  it("findDifferentTypes reports an exported value only the candidate has as added", async () => {
    const golden = "export type A = string;";
    const candidate = "export type A = string;\nexport const aValues = ['a'] as const;";

    expect(await findTypeDifferences(golden, candidate)).toEqual({
      changed: [],
      added: ["aValues"],
    });
  });

  it("findDifferentTypes keeps an enum whose member refers to another enum apart", async () => {
    const golden =
      "export enum A { x = 'a' }\nexport enum B { y = A.x }\nexport interface I { b: B }";
    const candidate =
      "export enum A { x = 'b' }\nexport enum B { y = A.x }\nexport interface I { b: B }";

    expect(await findDifferences(golden, candidate)).toEqual(["A", "I"]);
  });

  it("findDifferentTypes treats types that use the same enum text in both files as identical", async () => {
    const file =
      "export enum Color { Red = 'red' }\nexport enum Size { S = 's' }\n" +
      "export interface components { schemas: { A: { color: Color; red: Color.Red; size: Size } } }\n" +
      "export type paths = { '/a': components['schemas']['A'] };";

    expect(await findDifferences(file, `${file}\nexport type Extra = string;`)).toEqual(["Extra"]);
  });

  it("findDifferentTypes reports an enum of other members and the types that use it", async () => {
    const golden = "export enum Color { Red = 'red' }\nexport interface A { color: Color }";
    const candidate = "export enum Color { Red = 'RED' }\nexport interface A { color: Color }";

    expect(await findDifferences(golden, candidate)).toEqual(["A", "Color"]);
  });

  it("findDifferentTypes keeps an enum declared twice in one file apart from the other", async () => {
    const golden =
      "export enum Color { Red = 'red' }\nexport enum Color { Blue = 'blue' }\n" +
      "export interface A { color: Color }";
    const candidate = "export enum Color { Blue = 'blue' }\nexport interface A { color: Color }";

    expect(await findDifferences(golden, candidate)).toEqual(["A"]);
  });

  it("findDifferentTypes points only enums of the same text at the golden enum", async () => {
    const golden =
      "export enum Kept { A = 'a' }\nexport enum Changed { B = 'b' }\n" +
      "export interface K { value: Kept }\nexport interface C { value: Changed }";
    const candidate =
      "/** Kept */\nexport enum Kept { A = 'a' }\nexport enum Changed { B = 'c' }\n" +
      "export interface K { value: Kept }\nexport interface C { value: Changed }";

    expect(await findDifferences(golden, candidate)).toEqual(["C", "Changed"]);
  });

  it("findDifferentTypes checks the given texts, not the files stored at the paths", async () => {
    const directory = await createDirectory();
    const goldenPath = join(directory, "golden.ts");
    const candidatePath = join(directory, "candidate.ts");
    await writeFile(goldenPath, "export type S = 1;\nexport const sValues: S[] = [1];");
    await writeFile(candidatePath, "export type S = 2;");
    const rewritten = "export type S = 1;\nexport const sValues: 1[] = [1];";

    const differences = await new TypeScriptIdentityChecker().findDifferentTypes(
      { path: goldenPath, text: rewritten },
      { path: candidatePath, text: rewritten },
    );

    expect(differences).toEqual({ changed: [], added: [] });
  });

  it("findDifferentTypes points an enum exported by a list at the golden enum", async () => {
    const file = "enum S { A = 'a' }\nexport { S };\nexport interface P { s: S }\n";

    expect(await findDifferences(`${file}export type Z = 1;`, `${file}export type Z = 2;`)).toEqual(
      ["Z"],
    );
  });

  it("findDifferentTypes does not check a local enum under the name another one is exported as", async () => {
    const file = (value: string) =>
      `enum S { A = 'a' }\nenum T { B = '${value}' }\nexport { S as T };\n` +
      "export interface P { t: T }\n";

    expect(await findDifferences(file("b"), file("c"))).toEqual(["P"]);
  });

  it("findDifferentTypes keeps an enum exported under another name apart", async () => {
    const file = "enum S { A = 'a' }\nexport { S as T };\nexport interface P { s: S }\n";

    expect(await findDifferences(`${file}export type Z = 1;`, `${file}export type Z = 2;`)).toEqual(
      ["P", "Z"],
    );
  });
});
