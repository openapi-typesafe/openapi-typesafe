/**
 * The request init of one page of an infinite query: the init of the call with the page param in
 * its query. `params` is read the way the fetch client reads it, by the names its key reads
 * (`paramsRecordNames`): `query`, `path` and `header` by name, also behind a getter of a class,
 * and the query record by `for..in`, also its inherited members (ADR-046). The page init spread
 * `params` and its query, which copies own enumerable members alone, so a page of a call with
 * `get path()` sent `/items/%7Bid%7D` and no `params.header`, while `useQuery` sent them and the
 * key held them.
 */
import { enumerableNames } from "./key-read.js";
import { paramsRecordNames } from "./params-key.js";

/** The page of an infinite query a request fetches. */
export interface PageRequest {
  /** The query parameter the page param is sent as. */
  readonly pageParamName: string;
  readonly pageParam: unknown;
}

/** The members of an object by `names`, read as the fetch client reads them. */
function membersByName(value: object, names: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(
    names.map((name) => [name, (value as Record<string, unknown>)[name]] as const),
  );
}

/** The members the fetch client's query serializer sends of a query record: `for..in` lists. */
function queryMembers(query: unknown): Record<string, unknown> {
  return typeof query === "object" && query !== null
    ? membersByName(query, enumerableNames(query))
    : {};
}

/**
 * The request init of one page: the call's init with its `params` read as the key reads them
 * and the page param in a new query record on top of the call's query members, which the caller
 * keeps as they are. An `undefined` page param (the first page with `initialPageParam:
 * undefined`) is left out instead of being sent as `0` (upstream #2715, #2340, ADR-022), so a
 * cursor API gets no cursor on the first page. A getter that throws throws here, so the query
 * reports it, as the fetch client does when it reads the call's own `params`.
 */
export function pageInit(init: unknown, { pageParamName, pageParam }: PageRequest): object {
  // A copy first, as the fetch client spreads the init: a getter of an init class or an
  // inherited member is not sent, by a page as by `client.GET`.
  const { params, ...rest } = { ...(init ?? {}) } as { params?: unknown };
  const records = typeof params === "object" && params !== null ? params : {};
  const read = membersByName(records, paramsRecordNames(records));
  const page = pageParam === undefined ? {} : { [pageParamName]: pageParam };
  return { ...rest, params: { ...read, query: { ...queryMembers(read.query), ...page } } };
}
