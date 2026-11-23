import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import createFetchClient, { type RequestOptions } from "openapi-typesafe-fetch";
import type { ReactNode } from "react";
import { describe, expect, expectTypeOf, it } from "vitest";
import createClient from "../src/index.js";
import { type CLIENT_OPTION_NAMES, readInit } from "../src/init-read.js";

/**
 * The init of a call is read as the fetch client reads it: its options by name, so a getter of an
 * init class counts, and its other own enumerable members. The hooks spread the init, which
 * dropped such getters: `useQuery` sent no `params` of an init class, while every page of
 * `useInfiniteQuery` read them by name, and the key held neither.
 */

type Paths = {
  "/items": {
    get: {
      parameters: { query?: { q?: string; cursor?: number }; header?: { "x-param"?: string } };
      responses: { 200: { content: { "application/json": { next?: number } } } };
    };
    post: {
      parameters: { query?: { q?: string } };
      responses: { 200: { content: { "application/json": { next?: number } } } };
    };
  };
};

const BASE_URL = "https://api.example.com";
const INIT_HEADER = "x-init";

/** An init whose options are getters of a class, as a view model may hold them. */
class ItemsInit {
  readonly #query = "1";
  get params(): { query: { q: string } } {
    return { query: { q: this.#query } };
  }
  get headers(): Record<string, string> {
    return { [INIT_HEADER]: "i" };
  }
}

type SentRequest = { url: string; header: string | null };

function recordingHooks() {
  const requests: SentRequest[] = [];
  const fetchClient = createFetchClient<Paths>({
    baseUrl: BASE_URL,
    fetch: async (request) => {
      requests.push({ url: request.url, header: request.headers.get(INIT_HEADER) });
      return Response.json({});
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

describe("an init class with getters", () => {
  it("useQuery, useInfiniteQuery and useMutation send the getters' params and headers", async () => {
    const { $api, queryClient, requests } = recordingHooks();
    const pages = { initialPageParam: 1, getNextPageParam: () => undefined };
    const { result } = renderHook(
      () => ({
        query: $api.useQuery("get", "/items", new ItemsInit() as never),
        infinite: $api.useInfiniteQuery("get", "/items", new ItemsInit() as never, pages),
        mutation: $api.useMutation("post", "/items"),
      }),
      { wrapper: wrapperOf(queryClient) },
    );
    await waitFor(() => expect(result.current.infinite.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    await act(() => result.current.mutation.mutateAsync(new ItemsInit() as never));

    expect(requests).toHaveLength(3);
    expect(requests).toContainEqual({ url: `${BASE_URL}/items?q=1`, header: "i" });
    expect(requests).toContainEqual({ url: `${BASE_URL}/items?q=1&cursor=1`, header: "i" });
    expect(requests.filter((request) => request.url === `${BASE_URL}/items?q=1`)).toHaveLength(2);
  });

  it("queryOptions keys the getters' params and headers", () => {
    const { $api } = recordingHooks();

    expect($api.queryOptions("get", "/items", new ItemsInit() as never).queryKey[2]).toEqual({
      params: { query: { q: "1" } },
      headers: { [INIT_HEADER]: "i" },
      baseUrl: BASE_URL,
    });
  });

  it("queryOptions with a getter that throws keys without it and the query reports it", async () => {
    const { $api, queryClient } = recordingHooks();
    const init = {
      get params(): never {
        throw new Error("params failed");
      },
    };
    const options = $api.queryOptions("get", "/items", init as never);

    expect(options.queryKey).toEqual(["get", "/items", { baseUrl: BASE_URL }]);
    await expect(queryClient.fetchQuery(options)).rejects.toThrow("params failed");
  });

  it("queryOptions with headers read once and a getter that throws reports it in the query", async () => {
    const { $api, queryClient } = recordingHooks();
    const init = {
      headers: new Map([[INIT_HEADER, "i"]]).entries(),
      get params(): never {
        throw new Error("params failed");
      },
    };
    const options = $api.queryOptions("get", "/items", init as never);

    expect(options.queryKey[2]).toEqual({ headers: { [INIT_HEADER]: "i" }, baseUrl: BASE_URL });
    await expect(queryClient.fetchQuery(options)).rejects.toThrow("params failed");
  });
});

describe("readInit", () => {
  it("readInit reads no getter until a member is read", () => {
    let reads = 0;
    const init = {
      get headers(): Record<string, string> {
        reads += 1;
        return {};
      },
    };

    const read = readInit(init);

    expect(reads).toBe(0);
    expect(read.headers).toEqual({});
    expect(reads).toBe(1);
  });

  it("readInit keeps an option the init does not have out of its members", () => {
    expect(Object.keys(readInit({ cache: "no-store" }))).toEqual(["cache"]);
  });

  it("readInit of a value that is no object returns it", () => {
    expect(readInit(undefined)).toBeUndefined();
  });

  it("readInit leaves out an inherited member that is no option, as the client spreads it", () => {
    class WithCache {
      get cache(): string {
        return "no-store";
      }
    }

    expect(Object.keys(readInit(new WithCache()))).toEqual([]);
    expect(Object.keys(readInit(Object.create({ cache: "no-store" })))).toEqual([]);
  });

  it("readInit of an init whose members cannot be listed returns it, for the request to report", () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();

    expect(readInit(proxy)).toBe(proxy);
  });

  it("CLIENT_OPTION_NAMES are the client's request options and its Request option", () => {
    type Operation = Paths["/items"]["get"] & {
      requestBody: { content: { "text/plain": string } };
    };

    expectTypeOf<(typeof CLIENT_OPTION_NAMES)[number]>().toEqualTypeOf<
      keyof RequestOptions<Operation> | "Request"
    >();
  });
});
