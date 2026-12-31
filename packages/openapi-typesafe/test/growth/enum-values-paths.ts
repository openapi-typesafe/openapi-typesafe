import openapiTS, { astToString, type OpenAPI3 } from "../../src/index.js";
import { documentWith } from "../defensive/defensive-helpers.js";

/**
 * Paths whose URLs match the template of another path too, each with an enum of its own at one
 * place. With `--enum-values` and `--path-params-as-types` each array is checked against the type
 * its URL has, which only the other path's values contradict, and then against its own path.
 */

/** The schemas of paths by URL, and the component schemas they name. */
interface PathSchemas {
  readonly bodies: Readonly<Record<string, object>>;
  readonly components?: Readonly<Record<string, object>>;
}

const enumOf = (text: string) => ({ type: "string", enum: [`value of ${text}`] });
const objectOf = (name: string, schema: object) => ({
  type: "object",
  properties: { [name]: schema },
});

function enumsOf(urls: readonly string[]): PathSchemas {
  return { bodies: Object.fromEntries(urls.map((url) => [url, enumOf(url)])) };
}

function numbered<T>(size: number, build: (at: number) => T): T[] {
  return Array.from({ length: size }, (_, at) => build(at));
}

/** A pair of paths whose body extends a component of its own. */
function extendedPair(at: number): [string, object][] {
  const base = { $ref: `#/components/schemas/Base${at}` };
  return [`/r${at}/{id}`, `/r${at}/{id}/sub`].map((url) => [
    url,
    { allOf: [base, objectOf("kind", enumOf(url))] },
  ]);
}

/** The paths of `size` steps. */
export const COVERED_PATH_SHAPES: Readonly<Record<string, (size: number) => PathSchemas>> = {
  "pairs of templates": (size) =>
    enumsOf(numbered(size, (at) => [`/r${at}/{id}`, `/r${at}/{id}/sub`]).flat()),
  "templates under one wide template": (size) =>
    enumsOf(numbered(size, (at) => (at === 0 ? "/{id}" : `/{id}/t${at}`))),
  "bodies that extend components": (size) => ({
    bodies: Object.fromEntries(numbered(size, extendedPair).flat()),
    components: Object.fromEntries(
      numbered(size, (at) => [`Base${at}`, objectOf("id", { type: "string" })]),
    ),
  }),
};

function operationOf(schema: object): Record<string, unknown> {
  const parameters = [{ name: "id", in: "path", required: true, schema: { type: "string" } }];
  const content = { "application/json": { schema } };
  return { parameters, responses: { 200: { description: "OK", content } } };
}

/** The types of `size` steps of the shape. */
export async function coveredPathsRun(size: number, shape: unknown): Promise<string> {
  const schemasOf = COVERED_PATH_SHAPES[String(shape)];
  if (schemasOf === undefined) {
    throw new Error(`no shape of covered paths ${String(shape)}`);
  }
  const { bodies, components = {} } = schemasOf(size);
  const entries = Object.entries(bodies);
  const paths = Object.fromEntries(entries.map(([url, body]) => [url, { get: operationOf(body) }]));
  const options = { silent: true, enumValues: true, pathParamsAsTypes: true };
  const document = documentWith(components, paths) as unknown as OpenAPI3;
  return astToString(await openapiTS(document, options));
}
