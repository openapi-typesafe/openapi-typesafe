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

/**
 * The schemas of the path parameters named so; any other is a string. Under
 * `--path-params-as-types` a boolean is `${boolean}`, which reads as two keys (`true`, `false`).
 */
const PARAMETER_SCHEMAS: Readonly<Record<string, object>> = {
  flag: { type: "boolean" },
  other: { type: "boolean" },
};

/** A GET whose path parameters are the placeholders of its key. */
function operationAt(key: string): Record<string, unknown> {
  const names = [...key.matchAll(/\{(\w+)\}/g)].map(([, name]) => name ?? "");
  const parameters = names.map((name) => ({
    name,
    in: "path",
    required: true,
    schema: PARAMETER_SCHEMAS[name] ?? { type: "string" },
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

/**
 * The template keys a `$ref` reads by: the shapes of ADR-047, and those whose templates share
 * their first text (`/api/{id}/…`, or `/` before a first placeholder), which the signature trie
 * tells apart by a later segment (`template-trie.ts`).
 */
export const REF_KEY_SHAPES: Readonly<Record<string, (at: number) => string>> = {
  "a shared first text": (at) => `/api/{id}/items${at}`,
  "a first placeholder": (at) => `/{id}/items${at}`,
  "a shared first text and a placeholder in the segment": (at) => `/api/{id}/items${at}.{format}`,
  ...Object.fromEntries(
    Object.entries(PATH_KEY_SHAPES).map(([name, pair]) => [name, (at: number) => pair(at)[0]]),
  ),
};

/**
 * The shapes whose templates share every segment up to a placeholder inside one, and differ only
 * after it: the trie gives each key all of them (ADR-021 rule 4).
 */
export const SHARED_SEGMENT_HEAD_SHAPES: ReadonlySet<string> = new Set([
  "a middle text without a slash",
  "a word end before a separator",
  "a word start after a separator",
  "a version between dots",
  "an OData key with two values",
]);

/** A GET whose response schema is a one-value enum, and whose path parameters are its key's. */
function operationWithBody(key: string, value: string): Record<string, unknown> {
  const content = { "application/json": { schema: { type: "string", enum: [value] } } };
  const { get } = operationAt(key) as { get: Record<string, unknown> };
  return { get: { ...get, responses: { 200: { description: "OK", content } } } };
}

/** The `$ref` into the response schema of the path of a key. */
function bodyRef(key: string): { $ref: string } {
  const pointer = key.replaceAll("~", "~0").replaceAll("/", "~1");
  return { $ref: `#/paths/${pointer}/get/responses/200/${JSON_BODY}` };
}

/** `$ref`s into templates under `--path-params-as-types`, one schema per template. */
async function refsIntoRun(keys: readonly string[]): Promise<string> {
  const paths = Object.fromEntries(keys.map((key, at) => [key, operationWithBody(key, `v${at}`)]));
  const schemas = Object.fromEntries(keys.map((key, at) => [`Item${at}`, bodyRef(key)]));
  const document = documentWith(schemas, paths) as unknown as OpenAPI3;
  return astToString(await openapiTS(document, { silent: true, pathParamsAsTypes: true }));
}

/** `size` templates of the shape under `--path-params-as-types`, each with a `$ref` into it. */
export async function templateRefsRun(size: number, shape: unknown): Promise<string> {
  const keyAt = REF_KEY_SHAPES[String(shape)];
  if (keyAt === undefined) {
    throw new Error(`no ref key shape ${String(shape)}`);
  }
  return refsIntoRun(Array.from({ length: size }, (_, at) => keyAt(at)));
}

/** A `$ref` into a template whose first segment is `size` letters long. */
export async function longHeadRefRun(size: number): Promise<string> {
  const key = `/${"a".repeat(size)}/{id}`;
  const paths = { [key]: operationWithBody(key, "long") };
  const document = documentWith({ Long: bodyRef(key) }, paths) as unknown as OpenAPI3;
  return astToString(await openapiTS(document, { silent: true, pathParamsAsTypes: true }));
}

/**
 * A `$ref` into a template of `size` segments, beside a template of three placeholders: each
 * placeholder of that one may hold any number of the key's segments.
 */
export async function deepTemplateRefRun(size: number): Promise<string> {
  const segments = Array.from({ length: size }, (_, at) => `/s${at}`).join("");
  const key = `/{id}${segments}`;
  const wide = "/{a}/{b}/{c}";
  const paths = { [key]: operationWithBody(key, "deep"), [wide]: operationWithBody(wide, "wide") };
  const document = documentWith({ Deep: bodyRef(key) }, paths) as unknown as OpenAPI3;
  return astToString(await openapiTS(document, { silent: true, pathParamsAsTypes: true }));
}

/**
 * `keyCount` templates of one placeholder, `size` equal literal segments and a last segment of
 * their own (`/{a}/s/…/s/x0`), each with a `$ref` into it. The placeholder may hold any number of
 * the key's segments, so a walk that enters the literal segments again from each of them reads
 * the square of them. A template `/{a}/z` beside them is a child of the placeholder's node that
 * no key holds, so the walk reads every segment of each key there and must take the first `s`
 * child only once.
 */
export async function repeatedSegmentsRun(size: number, keyCount: unknown): Promise<string> {
  const repeated = "/s".repeat(size);
  const keys = Array.from({ length: Number(keyCount) }, (_, at) => `/{a}${repeated}/x${at}`);
  return refsIntoRun([...keys, "/{a}/z"]);
}

/** A `$ref` into a template whose placeholder follows `size` letters in its segment. */
export async function longLeadingRefRun(size: number): Promise<string> {
  return refsIntoRun([`/${"a".repeat(size)}{id}`]);
}

/**
 * `size` templates `/{a}/x<at>`, and a `$ref` into a template whose key holds every one of their
 * last segments (`/{a}/x0/x1/…`): the walk finds each of the `size` children of the placeholder's
 * node in that key, and asks for each whether it has found it before.
 */
export async function manyChildrenRefRun(size: number): Promise<string> {
  const children = Array.from({ length: size }, (_, at) => `/{a}/x${at}`);
  const long = `/{a}${Array.from({ length: size }, (_, at) => `/x${at}`).join("")}`;
  return refsIntoRun([long, ...children]);
}

/**
 * Each key segment `s0` gives the walk two ids to read: its text and its empty leading text. A
 * node reads the key only where it has more children than ids left, so the key repeats `s0` once
 * for this many children.
 */
const CHILDREN_PER_REPEAT = 3;

/**
 * Templates `/{a}/s<at>` and `/{a}/s0/u<at>`, `size` of each, and a `$ref` into a template whose
 * key repeats `/s0` a third as many times: the placeholder's node and its child `s0` have more
 * children than ids left, so they read the key, and the first meets `s0` at every segment.
 */
export async function repeatedChildRefRun(size: number): Promise<string> {
  const indexes = Array.from({ length: size }, (_, at) => at);
  const siblings = indexes.map((at) => `/{a}/s${at}`);
  const nephews = indexes.map((at) => `/{a}/s0/u${at}`);
  const repeated = "/s0".repeat(Math.floor(size / CHILDREN_PER_REPEAT));
  return refsIntoRun([`/{v}${repeated}`, ...siblings, ...nephews]);
}

/**
 * `size` literal paths `/p<at>` beside two templates that overlap (`/{a}/z`, `/{b}/z`), each with
 * a `$ref` into it: the overlap check writes `paths` as an intersection (ADR-047), so every `$ref`
 * asks whether that intersection is `never`.
 */
export async function overlappingPathsRefRun(size: number): Promise<string> {
  const literals = Array.from({ length: size }, (_, at) => `/p${at}`);
  return refsIntoRun([...literals, "/{a}/z", "/{b}/z"]);
}

/**
 * `size` resources, each a template `/r<at>/{id}` beside a literal `/r<at>/me` of another response
 * type, with a `$ref` into each path: each template covers its literal and rejects it, so `paths`
 * is an intersection of a part per resource (ADR-047), as in many REST documents.
 */
export async function restRun(size: number): Promise<string> {
  const resources = Array.from({ length: size }, (_, at) => [`/r${at}/{id}`, `/r${at}/me`]);
  return refsIntoRun(resources.flat());
}

/**
 * Resources as in `restRun` whose template has `${boolean}` placeholders (`PARAMETER_SCHEMAS`),
 * so the `$ref` into it has a key of several shapes, and reads the parts that may hold any of
 * them. An enum parameter is `${string}`, one shape, so it is not among them.
 */
export const SHAPED_RESOURCES: Readonly<Record<string, KeyPair>> = {
  "a boolean placeholder": (at) => [`/r${at}/{flag}/{id}`, `/r${at}/true/me`],
  "a last boolean placeholder": (at) => [`/r${at}/{id}/{flag}`, `/r${at}/me/true`],
  "two boolean placeholders": (at) => [`/r${at}/{flag}/{other}/{id}`, `/r${at}/true/false/me`],
};

/** `size` resources of the shape, each template beside the literal it covers, as `restRun`. */
export async function shapedRestRun(size: number, shape: unknown): Promise<string> {
  const pair = SHAPED_RESOURCES[String(shape)];
  if (pair === undefined) {
    throw new Error(`no shaped resource ${String(shape)}`);
  }
  return refsIntoRun(Array.from({ length: size }, (_, at) => pair(at)).flat());
}

/** `size` pairs of identical templates `/{a}/z<at>` and `/{b}/z<at>`, each with a `$ref`. */
export async function identicalTemplatePairsRun(size: number): Promise<string> {
  const pairs = Array.from({ length: size }, (_, at) => [`/{a}/z${at}`, `/{b}/z${at}`]);
  return refsIntoRun(pairs.flat());
}

/** The letters before the placeholder of each template of `leadingBelowNodesRun`. */
const BELOW_NODE_LEADING_LENGTH = 20;

/**
 * `size` templates `/{p}/c<at>/aaa…{q}/zzz`, and a `$ref` into a template whose key holds every
 * `c<at>`, then `size` segments one letter shorter than that leading text: below the placeholder
 * each node `c<at>` looks for its open child in the rest of the key and never finds it.
 */
export async function leadingBelowNodesRun(size: number): Promise<string> {
  const leading = "a".repeat(BELOW_NODE_LEADING_LENGTH);
  const names = Array.from({ length: size }, (_, at) => `/c${at}`);
  const templates = names.map((name) => `/{p}${name}/${leading}{q}/zzz`);
  const long = `/{v}${names.join("")}${`/${leading.slice(1)}`.repeat(size)}`;
  return refsIntoRun([long, ...templates]);
}
