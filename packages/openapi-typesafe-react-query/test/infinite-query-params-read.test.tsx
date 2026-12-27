import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import createFetchClient from "openapi-typesafe-fetch";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import createClient from "../src/index.js";
import { pageInit } from "../src/page-init.js";

/**
 * Every page of an infinite query sends the request of `useQuery` with the page param added:
 * `params` is read as the fetch client and the key read it, by name, also behind a getter of a
 * class, and the query record by `for..in`, also its inherited members. The page init spread
 * `params` and its query, which dropped them: `/items/%7Bid%7D?cursor=1`, and no header.
 */

type Page = { next?: number };

type Paths = {
  "/items/{id}": {
    get: {
      parameters: {
        path: { id: number };
        query?: { filter?: string; cursor?: number };
        header?: { "x-tenant"?: string };
      };
      responses: { 200: { content: { "application/json": Page } } };
    };
  };
};

const BASE_URL = "https://api.example.com";
const TENANT = "x-tenant";

/** Params whose records are getters of a class, as a view model may hold them. */
class ItemParams {
  readonly #id: number;
  constructor(id: number) {
    this.#id = id;
  }
  get path(): { id: number } {
    return { id: this.#id };
  }
  get header(): { "x-tenant": string } {
    return { [TENANT]: "t1" };
  }
}

/** A query record whose members come from its prototype and whose `toJSON` sends nothing. */
class FilterQuery {
  toJSON(): string {
    return "not sent";
  }
}
Object.defineProperty(FilterQuery.prototype, "filter", { value: "a", enumerable: true });

type SentRequest = { url: string; tenant: string | null };

/** Hooks whose fetch answers two pages, then fails once, and records every request. */
function recordingHooks() {
  const requests: SentRequest[] = [];
  const fetchClient = createFetchClient<Paths>({
    baseUrl: BASE_URL,
    fetch: async (request) => {
      requests.push({ url: request.url, tenant: request.headers.get(TENANT) });
      const cursor = new URL(request.url).searchParams.get("cursor");
      return Response.json(cursor === "1" ? { next: 2 } : {});
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { $api: createClient(fetchClient), queryClient, requests };
}

function wrapperOf(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

const PAGES = { initialPageParam: 1, getNextPageParam: (page: Page) => page.next };

/** The requests of `useQuery` and of an infinite query's first page, next page and refetch. */
async function requestsOf(init: object) {
  const { $api, queryClient, requests } = recordingHooks();
  const { result } = renderHook(
    () => ({
      query: $api.useQuery("get", "/items/{id}", init as never),
      infinite: $api.useInfiniteQuery("get", "/items/{id}", init as never, PAGES),
    }),
    { wrapper: wrapperOf(queryClient) },
  );
  await waitFor(() => expect(result.current.infinite.isSuccess).toBe(true));
  await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
  await act(() => result.current.infinite.fetchNextPage());
  await act(() => result.current.infinite.refetch());
  return requests;
}

describe("useInfiniteQuery reads params as the fetch client does", () => {
  it("useInfiniteQuery with getter path and header records sends them on every page", async () => {
    const requests = await requestsOf({ params: new ItemParams(7) });
    const pages = requests.filter((request) => request.url.includes("cursor"));

    expect(requests).toContainEqual({ url: `${BASE_URL}/items/7`, tenant: "t1" });
    expect(pages.map((request) => request.url)).toEqual([
      `${BASE_URL}/items/7?cursor=1`,
      `${BASE_URL}/items/7?cursor=2`,
      `${BASE_URL}/items/7?cursor=1`,
      `${BASE_URL}/items/7?cursor=2`,
    ]);
    expect(pages.every((request) => request.tenant === "t1")).toBe(true);
  });

  it("useInfiniteQuery with inherited query members sends them with the page", async () => {
    const query = Object.create({ filter: "a" });
    const requests = await requestsOf({ params: { path: { id: 1 }, query } });

    expect(requests.map((request) => request.url)).toContain(`${BASE_URL}/items/1?filter=a`);
    expect(requests.map((request) => request.url)).toContain(
      `${BASE_URL}/items/1?filter=a&cursor=1`,
    );
  });

  it("useInfiniteQuery with a query class sends its members, as useQuery does", async () => {
    const requests = await requestsOf({ params: { path: { id: 1 }, query: new FilterQuery() } });

    expect(requests.map((request) => request.url)).toContain(`${BASE_URL}/items/1?filter=a`);
    expect(requests.map((request) => request.url)).toContain(
      `${BASE_URL}/items/1?filter=a&cursor=2`,
    );
  });
});

describe("pageInit", () => {
  it("pageInit adds the page param on top and leaves the call's query as it was", () => {
    const query = { filter: "a", cursor: 0 };
    const init = { params: { query }, cache: "no-store" };

    const page = pageInit(init, { pageParamName: "cursor", pageParam: 3 });

    expect(page).toMatchObject({
      cache: "no-store",
      params: { query: { filter: "a", cursor: 3 } },
    });
    expect(query).toEqual({ filter: "a", cursor: 0 });
  });

  it("pageInit keeps the other members of params, which a middleware gets", () => {
    const page = pageInit({ params: { extra: 1 } }, { pageParamName: "cursor", pageParam: 1 });

    expect(page).toEqual({ params: { extra: 1, query: { cursor: 1 } } });
  });

  it("pageInit with an undefined page param sends none", () => {
    const page = pageInit(undefined, { pageParamName: "cursor", pageParam: undefined });

    expect(page).toEqual({ params: { query: {} } });
  });

  it("pageInit with a getter that throws throws, for the query to report it", () => {
    const params = {
      get path(): never {
        throw new Error("path failed");
      },
    };

    expect(() => pageInit({ params }, { pageParamName: "cursor", pageParam: 1 })).toThrow(
      "path failed",
    );
  });
});
