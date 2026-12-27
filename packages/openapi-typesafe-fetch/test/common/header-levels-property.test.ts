import { describe, expect, it } from "vitest";
import createClient, { type HeadersOptions, mergeHeaders } from "../../src/index.js";

/**
 * A seeded property test of the header levels: random headers of the client and the request, in
 * every form the types take, and random `params.header`, checked against a plain model of the
 * documented rule. Per name, the highest level that gives a value wins (`params.header` >
 * request > client); `undefined` and `[]` give none and only `null` removes. Inside one level an
 * array appends its items, a list of pairs appends a name it repeats in any letter case, and a
 * record's later value that is no array replaces. The seed is fixed, so a failure repeats.
 */

type Paths = {
  "/items": {
    get: {
      parameters: { header?: Record<string, unknown> };
      responses: { 200: { content: { "application/json": { ok: boolean } } } };
    };
  };
};

type HeaderValue = string | number | boolean | (string | number | boolean)[] | null | undefined;
type Entries = [string, HeaderValue][];
type Form = { name: string; isPairs: boolean; make: (entries: Entries) => HeadersOptions };

const SEED = 0x5eed_0041;
const RUNS = 2000;
/**
 * The runs take about a second; a loaded CI runner may take several times that, past the
 * 5 s default, so each property test has its own limit.
 */
const PROPERTY_TIMEOUT_MS = 30_000;
const BASE_URL = "https://api.example.com";
const NAMES = ["x-a", "X-A", "x-b", "X-B"] as const;
const MAX_ENTRIES = 4;

/** Every kind of value `HeaderValue` takes, with no space at either end, which `Headers` trims. */
const VALUES: readonly HeaderValue[] = [
  "1",
  "",
  "v w",
  2,
  false,
  null,
  undefined,
  [],
  ["a"],
  ["a", "b"],
  ["", "c"],
  [3, true],
];

/**
 * Header parameter values with the text the `simple` style writes for each, worked out by hand
 * from RFC 6570: `undefined` when the value writes nothing, so it is skipped like an empty list.
 */
const PARAM_VALUES: readonly [unknown, string | null | undefined][] = [
  ["1", "1"],
  ["", ""],
  [0, "0"],
  [false, "false"],
  [null, null],
  [undefined, undefined],
  [[], undefined],
  [[""], undefined],
  [["", null], undefined],
  [[null, ""], undefined],
  [["a", "b"], "a,b"],
  [["a", null, "b"], "a,b"],
  [{}, undefined],
  [{ role: "a" }, "role,a"],
  [{ role: null }, undefined],
  [{ role: "" }, "role,"],
  [new Date(0), "1970-01-01T00:00:00.000Z"],
];

function* generated(entries: Entries): Generator<[string, HeaderValue]> {
  yield* entries;
}

const isScalar = (value: HeaderValue): value is string | number | boolean =>
  value !== null && value !== undefined && !Array.isArray(value);

/** The forms headers take. `Headers` and `URLSearchParams` hold text alone. */
const FORMS: readonly Form[] = [
  { name: "record", isPairs: false, make: (entries) => Object.fromEntries(entries) },
  { name: "pairs", isPairs: true, make: (entries) => entries },
  { name: "set", isPairs: true, make: (entries) => new Set(entries) },
  { name: "map", isPairs: true, make: (entries) => new Map(entries) },
  { name: "mapEntries", isPairs: true, make: (entries) => new Map(entries).entries() },
  { name: "generator", isPairs: true, make: generated },
];
const TEXT_FORMS: readonly Form[] = [
  { name: "headers", isPairs: true, make: (entries) => new Headers(textOf(entries)) },
  {
    name: "searchParams",
    isPairs: true,
    make: (entries) => new URLSearchParams(textOf(entries)) as unknown as HeadersOptions,
  },
];

const textOf = (entries: Entries): [string, string][] =>
  entries.map(([name, value]) => [name, String(value)]);

/** A small seeded generator (mulberry32): the same seed gives the same inputs on every run. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Level = { form: Form; entries: Entries };
type Case = { client: Level; request: Level; params: [string, unknown][]; paramTexts: Entries };

/** Random entries with names unique as written, as a record or a `Map` holds them. */
function randomEntries<T>(random: () => number, values: readonly T[]): [string, T][] {
  const pick = <V>(list: readonly V[]): V => list[Math.floor(random() * list.length)] as V;
  const entries = new Map<string, T>();
  for (let index = Math.floor(random() * (MAX_ENTRIES + 1)); index > 0; index -= 1) {
    entries.set(pick(NAMES), pick(values));
  }
  return Array.from(entries);
}

function randomLevel(random: () => number): Level {
  const entries = randomEntries(random, VALUES);
  const forms = entries.every(([, value]) => isScalar(value)) ? [...FORMS, ...TEXT_FORMS] : FORMS;
  return { form: forms[Math.floor(random() * forms.length)] as Form, entries };
}

function randomCase(random: () => number): Case {
  const client = randomLevel(random);
  const request = randomLevel(random);
  const params = randomEntries(random, PARAM_VALUES);
  return {
    client,
    request,
    params: params.map(([name, [value]]) => [name, value]),
    paramTexts: params.map(([name, [, text]]) => [name, text]),
  };
}

/** Whether a value gives a name a value, by the docs: `undefined` and `[]` give none. */
const givesValue = (value: HeaderValue): boolean =>
  value !== undefined && !(Array.isArray(value) && value.length === 0);

/** The texts a value sends on its own: none for `null`, each item of an array, else itself. */
const textsOf = (value: HeaderValue): string[] =>
  value === null ? [] : (Array.isArray(value) ? value : [value]).map(String);

/**
 * What one level sets, by the docs, as names in lower case with the texts the level gives them.
 * A name the level gives no value is not set, so the lower level's value stays. Inside the level
 * the values of one name are folded in order: `null` clears what came before, an array is added,
 * a repeated pair is added, and a record's later value that is no array replaces.
 */
function levelSets(entries: Entries, isPairs: boolean): Map<string, string[]> {
  const valuesByName = new Map<string, HeaderValue[]>();
  for (const [name, value] of entries.filter(([, entryValue]) => givesValue(entryValue))) {
    const key = name.toLowerCase();
    valuesByName.set(key, [...(valuesByName.get(key) ?? []), value]);
  }
  const sets = new Map<string, string[]>();
  for (const [name, values] of valuesByName) {
    const folded = values.reduce<string[]>((texts, value) => {
      const isAdded = value !== null && (isPairs || Array.isArray(value));
      return isAdded ? texts.concat(textsOf(value)) : textsOf(value);
    }, []);
    sets.set(name, folded);
  }
  return sets;
}

/**
 * A header value as a request sends it: `Request` copies its headers, which trims the spaces at
 * either end, so `1` and an empty text joined (`1, `) are sent as `1,`.
 */
function sentText(value: string): string {
  return value.trim();
}

/** A case as text for a failure message, with `undefined` shown, which JSON writes as `null`. */
function describeCase(testCase: Case): string {
  return JSON.stringify(testCase, (_key, value) => (value === undefined ? "(undefined)" : value));
}

/**
 * The headers the model sends for a case, as `Headers` lists them: sorted, joined by `, `. Per
 * name, the highest level that sets it wins (`params.header` > request > client); a name whose
 * winning texts are none (`null`) is not sent.
 */
function modelHeaders({ client, request, paramTexts }: Case): [string, string][] {
  const levels = [
    levelSets(paramTexts, false),
    levelSets(request.entries, request.form.isPairs),
    levelSets(client.entries, client.form.isPairs),
  ];
  const names = new Set(levels.flatMap((level) => Array.from(level.keys())));
  const sent: [string, string][] = [];
  for (const name of names) {
    const texts = levels.find((level) => level.has(name))?.get(name) ?? [];
    if (texts.length > 0) {
      sent.push([name, sentText(texts.join(", "))]);
    }
  }
  return sent.sort(([left], [right]) => (left < right ? -1 : 1));
}

/** The headers a GET of a case sends through a client. */
async function sentHeaders({ client, request, params }: Case): Promise<[string, string][]> {
  let sent: [string, string][] = [];
  const fetchClient = createClient<Paths>({
    baseUrl: BASE_URL,
    headers: client.form.make(client.entries),
    fetch: async (sentRequest) => {
      sent = Array.from(sentRequest.headers);
      return Response.json({ ok: true });
    },
  });
  await fetchClient.GET("/items", {
    headers: request.form.make(request.entries),
    params: { header: Object.fromEntries(params) },
  });
  return sent;
}

/** What one level sends for a name when it is the only level: `undefined` if it gives none. */
function levelValue(level: Level, name: string): string | null | undefined {
  const givesValue = level.entries.some(
    ([entryName, value]) =>
      entryName.toLowerCase() === name &&
      value !== undefined &&
      !(Array.isArray(value) && value.length === 0),
  );
  return givesValue ? mergeHeaders(level.form.make(level.entries)).get(name) : undefined;
}

describe("header levels of random headers in every form", () => {
  it(
    "GET with random headers at every level sends what the level rule gives",
    async () => {
      const random = seededRandom(SEED);
      for (let run = 0; run < RUNS; run += 1) {
        const testCase = randomCase(random);

        const sent = await sentHeaders(testCase);

        expect(sent, describeCase(testCase)).toEqual(modelHeaders(testCase));
      }
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    "GET with random headers sends each name as the highest level that gives it sends it",
    async () => {
      const random = seededRandom(SEED);
      for (let run = 0; run < RUNS; run += 1) {
        const testCase = randomCase(random);
        const paramLevel: Level = { form: FORMS[0] as Form, entries: testCase.paramTexts };

        const sent = new Map(await sentHeaders(testCase));

        for (const name of new Set(NAMES.map((name) => name.toLowerCase()))) {
          const levels = [paramLevel, testCase.request, testCase.client];
          const top = levels.map((level) => levelValue(level, name)).find((v) => v !== undefined);
          expect(sent.get(name) ?? null, `${name} ${describeCase(testCase)}`).toBe(
            top === undefined || top === null ? null : sentText(top),
          );
        }
      }
    },
    PROPERTY_TIMEOUT_MS,
  );
});
