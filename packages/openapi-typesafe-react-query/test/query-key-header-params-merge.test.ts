import { hashKey } from "@tanstack/react-query";
import createFetchClient from "openapi-typesafe-fetch";
import { describe, expect, it } from "vitest";
import createClient from "../src/index.js";

/**
 * The key reads `params.header` by the fetch client's rule for header parameters, which these
 * tests run on the same inputs: each value in the `simple` style, a value that sends nothing
 * (`undefined`, `[]`, `{}`) skipped, then the names folded in any letter case, a later value of a
 * name replacing it, above the plain `headers` of the request and of the client. Two inits with
 * one key send one set of headers.
 */

type Paths = {
  "/items": {
    get: {
      parameters: { header?: Record<string, unknown> };
      responses: { 200: { content: { "application/json": { ok: boolean } } } };
    };
  };
};

const NAME = "x-tenant";
const BASE_URL = "https://api.example.com";

/** Header parameter records by name, each a factory for a fresh value. */
const PARAM_HEADERS: Readonly<Record<string, () => Record<string, unknown>>> = {
  text: () => ({ [NAME]: "a" }),
  null: () => ({ [NAME]: null }),
  undefined: () => ({ [NAME]: undefined }),
  emptyArray: () => ({ [NAME]: [] }),
  nullItems: () => ({ [NAME]: [null, undefined] }),
  array: () => ({ [NAME]: ["a", "b"] }),
  arrayText: () => ({ [NAME]: "a,b" }),
  emptyObject: () => ({ [NAME]: {} }),
  nullMembers: () => ({ [NAME]: { role: null } }),
  object: () => ({ [NAME]: { role: "a" } }),
  date: () => ({ [NAME]: new Date(0) }),
  casesEmptyArray: () => ({ "X-Tenant": "a", [NAME]: [] }),
  casesEmptyObject: () => ({ "X-Tenant": "a", [NAME]: {} }),
  casesUndefined: () => ({ "X-Tenant": "a", [NAME]: undefined }),
  casesNullItems: () => ({ "X-Tenant": "a", [NAME]: [null] }),
  casesNullMembers: () => ({ "X-Tenant": "a", [NAME]: { role: null } }),
  nullItem: () => ({ [NAME]: [null] }),
  emptyText: () => ({ [NAME]: "" }),
  emptyTextItem: () => ({ [NAME]: [""] }),
  emptyTextThenNull: () => ({ [NAME]: ["", null] }),
  nullThenEmptyText: () => ({ [NAME]: [null, ""] }),
  emptyTextMember: () => ({ [NAME]: { role: "" } }),
  casesEmptyTextItem: () => ({ "X-Tenant": "a", [NAME]: [""] }),
  casesEmptyTextThenNull: () => ({ "X-Tenant": "a", [NAME]: ["", null] }),
  casesNullThenEmptyText: () => ({ "X-Tenant": "a", [NAME]: [null, ""] }),
  casesNull: () => ({ "X-Tenant": "a", [NAME]: null }),
  casesText: () => ({ "X-Tenant": "b", [NAME]: "a" }),
  casesReversed: () => ({ [NAME]: "a", "X-Tenant": "b" }),
};

/** The plain request headers each header parameter record is tried with. */
const PLAIN_HEADERS: readonly (Record<string, unknown> | undefined)[] = [
  undefined,
  { [NAME]: ["z"] },
  { "X-Tenant": "y" },
];

/** The client headers each init is sent with. */
const CLIENT_HEADERS: readonly Record<string, string>[] = [{}, { [NAME]: "client" }];

/** The headers each request sends, and the key of its init, for one client's headers. */
async function requestOf(clientHeaders: Record<string, string>, init: object) {
  let sent: [string, string][] = [];
  const fetchClient = createFetchClient<Paths>({
    baseUrl: BASE_URL,
    headers: clientHeaders,
    fetch: async (request) => {
      sent = Array.from(request.headers);
      return Response.json({ ok: true });
    },
  });
  const options = createClient(fetchClient).queryOptions("get", "/items", init as never);
  await options.queryFn?.({ signal: new AbortController().signal } as never);
  return { sent, key: hashKey(options.queryKey) };
}

/** Every init of a header parameter record and plain headers, made anew for each read. */
function inits(): (() => object)[] {
  return Object.values(PARAM_HEADERS).flatMap((makeHeader) =>
    PLAIN_HEADERS.map((headers) => () => ({ headers, params: { header: makeHeader() } })),
  );
}

describe("queryKeyInit params.header by the fetch client's header parameters", () => {
  it("queryKeyInit params.header of one key send one request for every pair of inits", async () => {
    for (const client of CLIENT_HEADERS) {
      const requests = await Promise.all(inits().map((make) => requestOf(client, make())));
      const sentByKey = new Map<string, [string, string][]>();
      for (const { key, sent } of requests) {
        expect(sent).toEqual(sentByKey.get(key) ?? sent);
        sentByKey.set(key, sent);
      }
    }
  });

  it("queryKeyInit with a header parameter in two cases, then empty, keeps it", async () => {
    const both = await requestOf({}, { params: { header: { "X-Tenant": "a", [NAME]: [] } } });
    const emptyOnly = await requestOf({}, { params: { header: { [NAME]: [] } } });

    expect(both.sent).toEqual([[NAME, "a"]]);
    expect(emptyOnly.sent).toEqual([]);
    expect(both.key).not.toBe(emptyOnly.key);
  });

  it("queryKeyInit with a header parameter of no value has the key of none", async () => {
    const empty = await requestOf({}, { params: { header: { [NAME]: {} } } });
    const none = await requestOf({}, {});

    expect(empty.key).toBe(none.key);
  });
});
