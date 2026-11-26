import openapiTS, { astToString, type OpenAPI3 } from "../../src/index.js";
import { documentWith } from "../defensive/defensive-helpers.js";

/**
 * Documents of many paths, through the real entry point: the template keys whose overlap check
 * reads each key's candidates (ADR-047), and `$ref`s into `paths` that the pointer checks read
 * member by member.
 */

const CYRILLIC_ZERO = 0x430;

/** A number written with one Cyrillic letter per digit. */
function cyrillic(at: number): string {
  return [...String(at)]
    .map((digit) => String.fromCharCode(CYRILLIC_ZERO + Number(digit)))
    .join("");
}

/** A template key and the one literal key it covers, by number. */
type KeyPair = (at: number) => readonly [string, string];

/**
 * The key shapes of ADR-047 that a check of every key against every template makes quadratic,
 * each with a template and the literal it covers.
 */
export const PATH_KEY_SHAPES: Readonly<Record<string, KeyPair>> = {
  // `/users/{id}/p<at>`: one first text, as on Microsoft Graph.
  "one first text": (at) => [`/users/{id}/p${at}`, `/users/me/p${at}`],
  // `/r<at>/{id}/a`: one last text, which every template ends with.
  "one last text": (at) => [`/r${at}/{id}/a`, `/r${at}/x/a`],
  "one first and last text": (at) => [`/u/{a}/m${at}/{b}/a`, `/u/x/m${at}/y/a`],
  // Ends with a placeholder, as most Graph templates do.
  "a last placeholder": (at) => [`/users/{a}/r${at}/{b}`, `/users/x/r${at}/y`],
  "a middle text without inner segment": (at) => [`/users/{a}/r${at}-{b}`, `/users/x/r${at}-y`],
  "a middle text without a slash": (at) => [`/a/{a}-v${at}-{b}`, `/a/x-v${at}-y`],
  "a word end before a separator": (at) => [`/a/{a}v${at}-{b}`, `/a/xv${at}-y`],
  "a word start after a separator": (at) => [`/a/{a}-v${at}{b}`, `/a/x-v${at}y`],
  "a non-ASCII word": (at) => [`/a/{a}/${cyrillic(at)}/{b}`, `/a/x/${cyrillic(at)}/y`],
  "a version between dots": (at) => [`/files/{a}.v${at}.{b}`, `/files/x.v${at}.y`],
  "an OData key with two values": (at) => [`/e/{a}/f(k={b},v${at}={c})`, `/e/x/f(k=a,v${at}=b)`],
  "an OData function key": (at) => [
    `/users/{a}/microsoft.graph.f${at}(x='{b}')`,
    `/users/x/microsoft.graph.f${at}(x='y')`,
  ],
};

/** A GET whose path parameters are the placeholders of its key. */
function operationAt(key: string): Record<string, unknown> {
  const names = [...key.matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
  const parameters = names.map((name) => ({
    name,
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
  return { get: { parameters, responses: { 200: { description: "OK" } } } };
}

/** `size` pairs of the shape, under `--path-params-as-types`, whose overlap check reads them. */
export async function pathKeysRun(size: number, shape: unknown): Promise<string> {
  const pair = PATH_KEY_SHAPES[String(shape)];
  if (pair === undefined) {
    throw new Error(`no path key shape ${String(shape)}`);
  }
  const keys = Array.from({ length: size }, (_, at) => pair(at)).flat();
  const paths = Object.fromEntries(keys.map((key) => [key, operationAt(key)]));
  const document = documentWith({}, paths) as unknown as OpenAPI3;
  return astToString(await openapiTS(document, { silent: true, pathParamsAsTypes: true }));
}

const JSON_BODY = "content/application~1json/schema";

/**
 * `size` template paths, each with a response schema, and one component per path that `$ref`s
 * that schema: each pointer reads its own member of `paths`. With `--path-params-as-types` (input
 * true) each key is an index signature, and each pointer reads every signature that may apply.
 */
export async function pathRefsRun(size: number, isTemplated: unknown): Promise<string> {
  const paths: Record<string, unknown> = {};
  const schemas: Record<string, unknown> = {};
  for (let at = 0; at < size; at += 1) {
    const content = { "application/json": { schema: { type: "string", enum: [`v${at}`] } } };
    paths[`/items${at}/{id}`] = {
      get: {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        responses: { 200: { description: "OK", content } },
      },
    };
    schemas[`Item${at}`] = { $ref: `#/paths/~1items${at}~1{id}/get/responses/200/${JSON_BODY}` };
  }
  const document = documentWith(schemas, paths) as unknown as OpenAPI3;
  const pathParamsAsTypes = isTemplated === true;
  return astToString(await openapiTS(document, { silent: true, pathParamsAsTypes }));
}
