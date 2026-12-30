import openapiTS, { astToString, type OpenAPI3 } from "../../src/index.js";
import { documentWith } from "../defensive/defensive-helpers.js";

/**
 * Paths whose URLs match the template of another path too, each with an enum of its own at one
 * place. With `--enum-values` and `--path-params-as-types` each array is checked against the type
 * its URL has, which only the other path's values contradict, and then against its own path.
 */

/** The paths of one step, by number. */
export const COVERED_PATH_SHAPES: Readonly<Record<string, (at: number) => readonly string[]>> = {
  "pairs of templates": (at) => [`/r${at}/{id}`, `/r${at}/{id}/sub`],
  "templates under one wide template": (at) => (at === 0 ? ["/{id}"] : [`/{id}/t${at}`]),
};

function operationOf(path: string): Record<string, unknown> {
  const schema = { type: "string", enum: [`value of ${path}`] };
  const parameters = [{ name: "id", in: "path", required: true, schema: { type: "string" } }];
  const content = { "application/json": { schema } };
  return { parameters, responses: { 200: { description: "OK", content } } };
}

/** The types of `size` steps of the shape. */
export async function coveredPathsRun(size: number, shape: unknown): Promise<string> {
  const pathsOf = COVERED_PATH_SHAPES[String(shape)];
  if (pathsOf === undefined) {
    throw new Error(`no shape of covered paths ${String(shape)}`);
  }
  const keys = Array.from({ length: size }, (_, at) => pathsOf(at)).flat();
  const paths = Object.fromEntries(keys.map((key) => [key, { get: operationOf(key) }]));
  const options = { silent: true, enumValues: true, pathParamsAsTypes: true };
  return astToString(await openapiTS(documentWith({}, paths) as unknown as OpenAPI3, options));
}
