import { hashKey } from "@tanstack/react-query";
import createFetchClient from "openapi-typesafe-fetch";
import { describe, expect, it } from "vitest";
import createClient from "../src/index.js";

/**
 * A seeded property test: random header inits, plain `headers` in every form together with
 * `params.header`, sent by clients with and without headers of their own. Two inits with one
 * query key must send one set of headers, so the key can never name two requests. The seed is
 * fixed, so a failure repeats; the count keeps the run within a second.
 */

type Paths = {
  "/items": {
    get: {
      parameters: { header?: Record<string, unknown> };
      responses: { 200: { content: { "application/json": { ok: boolean } } } };
    };
  };
};

const SEED = 0x5eed_0019;
const RUNS = 1500;
/**
 * The runs take about a second; a loaded CI runner may take several times that, past the
 * 5 s default, so each property test has its own limit.
 */
const PROPERTY_TIMEOUT_MS = 30_000;
const BASE_URL = "https://api.example.com";
const NAMES = ["x-a", "X-A", "x-b"] as const;
const CLIENT_HEADERS: readonly Record<string, string>[] = [{}, { "x-a": "c" }, { "X-B": "d" }];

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

/** Plain header values of every kind the types take, and a few they read as text. */
const PLAIN_VALUES = (): unknown[] => [
  "1",
  "",
  "a, b",
  5,
  true,
  null,
  undefined,
  [],
  ["a"],
  ["a", "b"],
  ["", "a"],
  [null],
];

/** Header parameter values: every form the `simple` style writes, also those that write none. */
const PARAM_VALUES = (): unknown[] => [
  "1",
  "",
  0,
  false,
  null,
  undefined,
  [],
  [""],
  ["", null],
  [null, undefined],
  ["a", "b"],
  {},
  { role: "a" },
  { role: null },
  { role: "" },
  new Date(0),
];

type Entries = [string, unknown][];

/** The forms plain headers take, each built from the same entries. */
const FORMS: readonly ((entries: Entries) => unknown)[] = [
  (entries) => entries,
  (entries) => Object.fromEntries(entries),
  (entries) => new Map(entries),
  (entries) => new Set(entries),
  (entries) => entries.values(),
];

/** A random init and how to build it anew, since an iterator is used up by one request. */
function randomInit(random: () => number): () => object {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const entriesOf = (values: () => unknown[]): Entries =>
    Array.from({ length: Math.floor(random() * 4) }, () => [pick(NAMES), pick(values())]);
  const plain = entriesOf(PLAIN_VALUES);
  const param = entriesOf(PARAM_VALUES);
  const form = pick(FORMS);
  return () => ({
    headers: form(plain.map(([name, value]) => [name, value])),
    params: { header: Object.fromEntries(param) },
  });
}

/** The key of an init and the headers its request sends, through one client. */
async function requestOf(clientHeaders: Record<string, string>, init: () => object) {
  let sent = "";
  const fetchClient = createFetchClient<Paths>({
    baseUrl: BASE_URL,
    headers: clientHeaders,
    fetch: async (request) => {
      sent = JSON.stringify(Array.from(request.headers));
      return Response.json({ ok: true });
    },
  });
  const $api = createClient(fetchClient);
  const key = hashKey($api.queryOptions("get", "/items", init() as never).queryKey);
  await $api
    .queryOptions("get", "/items", init() as never)
    .queryFn?.({} as never)
    .catch(() => {
      sent = "(failed)";
    });
  return { key, sent };
}

describe("query keys of random header inits", () => {
  it(
    "queryKeyInit of random header inits gives one key to one set of sent headers",
    async () => {
      const random = seededRandom(SEED);
      const inits = Array.from({ length: RUNS }, () => randomInit(random));
      for (const clientHeaders of CLIENT_HEADERS) {
        const sentByKey = new Map<string, string>();
        for (const init of inits) {
          const { key, sent } = await requestOf(clientHeaders, init);
          expect(sent, key).toBe(sentByKey.get(key) ?? sent);
          sentByKey.set(key, sent);
        }
      }
    },
    PROPERTY_TIMEOUT_MS,
  );
});
