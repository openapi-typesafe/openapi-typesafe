import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import createFetchClient from "openapi-typesafe-fetch";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import createClient from "../src/index.js";

/**
 * Every hook sends the init of a call as the fetch client sends it. The client copies the init by
 * a spread, so a getter of an init class or an inherited member is not sent, while it reads
 * `params.query`, `params.path` and `params.header` by name, so a getter there is. Each hook is
 * run on the same init as `client.GET` or `client.POST` and must send the same request, and the
 * key must be that of the init's own copy.
 */

type Paths = {
  "/items": {
    get: {
      parameters: { query?: { q?: string }; header?: { "x-param"?: string } };
      responses: { 200: { content: { "application/json": { ok?: boolean } } } };
    };
    post: {
      parameters: { query?: { q?: string }; header?: { "x-param"?: string } };
      responses: { 200: { content: { "application/json": { ok?: boolean } } } };
    };
  };
};

const BASE_URL = "https://api.example.com";

/** An init whose members are getters of a class, which a spread does not copy. */
class GetterInit {
  get params(): { query: { q: string } } {
    return { query: { q: "class" } };
  }
  get headers(): Record<string, string> {
    return { "x-init": "class" };
  }
}

/** An init class whose headers getter gives pairs that can be read once. */
class GetterOneShotHeaders {
  get headers(): Iterable<[string, string]> {
    return new Map([["x-init", "one-shot"]]).entries();
  }
}

/** Params whose records are getters of a class, which the client reads by name. */
class GetterParams {
  get query(): { q: string } {
    return { q: "params" };
  }
  get header(): { "x-param": string } {
    return { "x-param": "params" };
  }
}

/** The inits each hook and the client are given, by name. */
const INITS: Readonly<Record<string, () => object>> = {
  plain: () => ({ params: { query: { q: "plain" } }, headers: { "x-init": "plain" } }),
  classGetters: () => new GetterInit(),
  classOneShotHeaders: () => new GetterOneShotHeaders(),
  ownOneShotHeaders: () => ({ headers: new Map([["x-init", "own"]]).entries() }),
  inherited: () =>
    Object.create({ params: { query: { q: "inherited" } }, headers: { "x-init": "inherited" } }),
  paramsGetters: () => ({ params: new GetterParams() }),
};

type Sent = { method: string; url: string; headers: [string, string][] };

function recordingClient() {
  const requests: Sent[] = [];
  const fetchClient = createFetchClient<Paths>({
    baseUrl: BASE_URL,
    fetch: async (request) => {
      requests.push({
        method: request.method,
        url: request.url,
        headers: Array.from(request.headers),
      });
      return Response.json({});
    },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { fetchClient, $api: createClient(fetchClient), queryClient, requests };
}

function wrapperOf(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

/** The requests that the client and every hook send for one init, by sender. */
async function requestsOf(makeInit: () => object): Promise<Record<string, Sent | undefined>> {
  const { fetchClient, $api, queryClient, requests } = recordingClient();
  const last = () => requests[requests.length - 1];
  const sent: Record<string, Sent | undefined> = {};
  await fetchClient.GET("/items", makeInit() as never);
  sent.clientGet = last();
  await fetchClient.POST("/items", makeInit() as never);
  sent.clientPost = last();
  await queryClient.fetchQuery($api.queryOptions("get", "/items", makeInit() as never));
  sent.queryOptions = last();
  const pages = { initialPageParam: undefined, getNextPageParam: () => undefined };
  const { result } = renderHook(
    () => ({
      query: $api.useQuery("get", "/items", makeInit() as never),
      infinite: $api.useInfiniteQuery("get", "/items", makeInit() as never, pages),
      mutation: $api.useMutation("post", "/items"),
    }),
    { wrapper: wrapperOf(new QueryClient({ defaultOptions: { queries: { retry: false } } })) },
  );
  await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
  await waitFor(() => expect(result.current.infinite.isSuccess).toBe(true));
  const hookGets = requests.filter((request) => request.method === "GET").slice(-2);
  [sent.useQuery, sent.useInfiniteQuery] = hookGets;
  await act(() => result.current.mutation.mutateAsync(makeInit() as never));
  sent.useMutation = last();
  return sent;
}

describe("the init of every hook as the fetch client sends it", () => {
  it.each(Object.keys(INITS))(
    "each hook with a %s init sends what client.GET or client.POST sends",
    async (name) => {
      const sent = await requestsOf(INITS[name] as () => object);

      expect(sent.clientGet).toBeDefined();
      expect(sent.queryOptions).toEqual(sent.clientGet);
      expect(sent.useQuery).toEqual(sent.clientGet);
      expect(sent.useInfiniteQuery).toEqual(sent.clientGet);
      expect(sent.useMutation).toEqual(sent.clientPost);
    },
  );

  it.each(Object.keys(INITS))("queryOptions of a %s init has the key of its own copy", (name) => {
    const { $api } = recordingClient();
    const init = (INITS[name] as () => object)();

    expect($api.queryOptions("get", "/items", init as never).queryKey).toEqual(
      $api.queryOptions("get", "/items", { ...init } as never).queryKey,
    );
  });
});
