import openapiTS, { astToString, isOpenAPITypesafeError, type OpenAPI3 } from "../../src/index.js";
import { documentWith } from "../defensive/defensive-helpers.js";

/**
 * Inputs of the text scans that grow with a size, through the real entry point: a message that
 * the URL redaction reads, and a YAML document whose aliases the expansion check counts.
 */

/** Children of each level of a billion-laughs document. */
export const BOMB_WIDTH = 3;

/** The types a run prints, or the message of the typed error it fails with. */
async function outcomeOf(run: () => ReturnType<typeof openapiTS>): Promise<string> {
  try {
    return astToString(await run());
  } catch (error) {
    if (isOpenAPITypesafeError(error)) {
      return error.message;
    }
    throw error;
  }
}

/**
 * An unknown fix named by `size` copies of a unit (`input`), each of which may start a URL: the
 * error message quotes the name, and every message is redacted.
 */
export const redactedRun = (size: number, unit: unknown) =>
  outcomeOf(() => {
    const fix = [String(unit).repeat(size)] as never;
    return openapiTS(documentWith({}) as unknown as OpenAPI3, { silent: true, fix });
  });

/** A YAML document whose each level holds the previous level `BOMB_WIDTH` times. */
export function laughsYaml(levels: number): string {
  const lines = [`l0: &l0 [${Array(BOMB_WIDTH).fill("lol").join(", ")}]`];
  for (let level = 1; level < levels; level += 1) {
    lines.push(
      `l${level}: &l${level} [${Array(BOMB_WIDTH)
        .fill(`*l${level - 1}`)
        .join(", ")}]`,
    );
  }
  return ["openapi: 3.1.0", "info: { title: t, version: '1' }", "paths: {}", ...lines].join("\n");
}

/** The refusal of a billion-laughs document of `size` levels (a small one generates). */
export const laughsRun = (size: number) =>
  outcomeOf(() => openapiTS(laughsYaml(size), { silent: true }));
