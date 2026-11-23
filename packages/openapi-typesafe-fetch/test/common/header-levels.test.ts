import { describe, expect, it } from "vitest";
import createClient, {
  defaultBodySerializer,
  type HeadersOptions,
  mergeHeaders,
} from "../../src/index.js";

/**
 * Headers come in levels: the client's, the request's, and the request's `params.header`. The
 * first value a later level gives a name replaces what the earlier levels gave it, in every form;
 * a value that sends nothing (`undefined`, `[]`) keeps it and only `null` removes it. Inside one
 * level an array, and a name the pairs repeat, append. Every iterable is read by its pairs, any
 * other object as a record: an object was read as `Headers` when it had a `get` method.
 */

type Paths = {
  "/items": {
    get: {
      parameters: { header?: { accept?: string | string[] } };
      responses: { 200: { content: { "application/json": { ok: boolean } } } };
    };
    post: {
      requestBody: { content: { "text/plain": string } };
      responses: { 200: { content: { "application/json": { ok: boolean } } } };
    };
  };
};

const BASE_URL = "https://api.example.com";
const NAME = "accept";
const CLIENT_VALUE = "application/json";
const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded";

type HeaderValue = string | string[] | null | undefined;

function* generatedPairs(...pairs: [string, HeaderValue][]): Generator<[string, HeaderValue]> {
  yield* pairs;
}

/** Each form of request headers that gives `NAME` one value. */
const FORMS: Readonly<Record<string, (value: HeaderValue) => HeadersOptions>> = {
  record: (value) => ({ Accept: value }),
  pairs: (value) => [["Accept", value]],
  pairsInSet: (value) => new Set([["Accept", value] as const]),
  map: (value) => new Map([["Accept", value]]),
  mapEntries: (value) => new Map([["Accept", value]]).entries(),
  generator: (value) => generatedPairs(["Accept", value]),
};

/** The requests a client with `CLIENT_VALUE` for `NAME` sends. */
function recordingClient(requests: Request[], clientHeaders: HeadersOptions = {}) {
  return createClient<Paths>({
    baseUrl: BASE_URL,
    headers: clientHeaders,
    fetch: async (request) => {
      requests.push(request);
      return Response.json({ ok: true });
    },
  });
}

/** The value of `NAME` that a GET with these request headers sends. */
async function sentValue(headers: HeadersOptions): Promise<string | null | undefined> {
  const requests: Request[] = [];
  await recordingClient(requests, { Accept: CLIENT_VALUE }).GET("/items", { headers });
  return requests[0]?.headers.get(NAME);
}

describe("a request header replaces the client's in every form", () => {
  it.each(Object.keys(FORMS))(
    "GET with %s headers of an array sends its items alone",
    async (form) => {
      const make = FORMS[form] as (value: HeaderValue) => HeadersOptions;

      expect(await sentValue(make(["text/csv"]))).toBe("text/csv");
      expect(await sentValue(make(["text/csv", "text/html"]))).toBe("text/csv, text/html");
    },
  );

  it.each(Object.keys(FORMS))(
    "GET with %s headers of an empty array keeps the client's",
    async (form) => {
      const make = FORMS[form] as (value: HeaderValue) => HeadersOptions;

      expect(await sentValue(make([]))).toBe(CLIENT_VALUE);
    },
  );

  it.each(Object.keys(FORMS))("GET with %s headers of text, null, undefined", async (form) => {
    const make = FORMS[form] as (value: HeaderValue) => HeadersOptions;

    expect(await sentValue(make("text/csv"))).toBe("text/csv");
    expect(await sentValue(make(null))).toBeNull();
    expect(await sentValue(make(undefined))).toBe(CLIENT_VALUE);
  });

  it("GET with Headers and URLSearchParams headers sends their value alone", async () => {
    expect(await sentValue(new Headers({ Accept: "text/csv" }))).toBe("text/csv");
    expect(await sentValue(new URLSearchParams({ Accept: "text/csv" }))).toBe("text/csv");
  });

  it("GET with params.header replaces a request header array", async () => {
    const requests: Request[] = [];
    const client = recordingClient(requests, { Accept: CLIENT_VALUE });

    await client.GET("/items", { headers: { Accept: ["a"] }, params: { header: { accept: "b" } } });
    await client.GET("/items", { headers: { Accept: ["a"] }, params: { header: { accept: [] } } });

    expect(requests.map((request) => request.headers.get(NAME))).toEqual(["b", "a"]);
  });

  it("POST with a Content-Type array replaces the JSON one", async () => {
    const requests: Request[] = [];
    const client = recordingClient(requests);

    await client.POST("/items", { body: "hi", headers: { "Content-Type": ["text/plain"] } });

    expect(requests[0]?.headers.get("content-type")).toBe("text/plain");
    expect(await requests[0]?.text()).toBe("hi");
  });
});

describe("one level of headers appends", () => {
  it("mergeHeaders with a record of two arrays for one name sends both", () => {
    const headers = mergeHeaders({ Accept: CLIENT_VALUE }, { Accept: ["a"], accept: ["b"] });

    expect(headers.get(NAME)).toBe("a, b");
  });

  it("mergeHeaders with a record of an array, then text, for one name sends the text", () => {
    expect(mergeHeaders({ Accept: ["a"], accept: "b" }).get(NAME)).toBe("b");
  });

  it("mergeHeaders with a name set and then null in one level sends none", () => {
    const pairs: [string, string | null][] = [
      ["Accept", "a"],
      [NAME, null],
    ];

    expect(mergeHeaders(pairs).get(NAME)).toBeNull();
    expect(mergeHeaders({ Accept: "a", accept: null }).get(NAME)).toBeNull();
  });

  it("mergeHeaders with a Map that gives a name in two cases joins both", () => {
    const pairs = new Map([
      ["Accept", "a"],
      [NAME, "b"],
    ]);

    expect(mergeHeaders({ Accept: CLIENT_VALUE }, pairs).get(NAME)).toBe("a, b");
  });

  it("mergeHeaders with Headers that hold two cookies keeps both", () => {
    const headers = new Headers([
      ["set-cookie", "a=1"],
      ["set-cookie", "b=2"],
    ]);

    expect(mergeHeaders(headers).getSetCookie()).toEqual(["a=1", "b=2"]);
  });
});

/** Pairs in a class with a `get` method and no `entries()`. */
class PairList {
  readonly #pairs: [string, string][];
  constructor(pairs: [string, string][]) {
    this.#pairs = pairs;
  }
  get(name: string): string | undefined {
    return this.#pairs.find(([pairName]) => pairName === name)?.[1];
  }
  *[Symbol.iterator](): Generator<[string, string]> {
    yield* this.#pairs;
  }
}

/** Own header members in a class whose `get` method is no way to read them. */
class HeaderBag {
  readonly accept = "text/csv";
  get(): null {
    return null;
  }
}

describe("headers are read by what they are, not by a get method", () => {
  it("mergeHeaders with URLSearchParams that repeat a name joins both", () => {
    expect(mergeHeaders(new URLSearchParams("accept=1&accept=2")).get(NAME)).toBe("1, 2");
  });

  it("mergeHeaders with an iterable class of pairs and a get method reads its pairs", () => {
    expect(mergeHeaders(new PairList([[NAME, "1"]])).get(NAME)).toBe("1");
  });

  it("mergeHeaders with a class that is not iterable reads its own members", () => {
    expect(mergeHeaders(new HeaderBag() as never).get(NAME)).toBe("text/csv");
  });

  it("defaultBodySerializer with a Map of a lower case Content-Type sends a form", () => {
    const headers = new Map([["content-type", FORM_CONTENT_TYPE]]);

    expect(defaultBodySerializer({ a: "1" }, headers)).toBe("a=1");
  });
});
