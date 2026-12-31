// A stream body may be an async iterable (`RawRequestBody`). The reference brings that type into a
// project whose `lib` is older than ES2018, which fails with TS2583 otherwise. The declaration
// build copies it into the published declarations (build.config.ts).
/// <reference lib="es2018.asynciterable" />
import type {
  ErrorMapBodies,
  FilterKeys,
  HttpMethod,
  IsAnyResponseMap,
  IsOperationRequestBodyOptional,
  MediaType,
  OperationRequestBodyContent,
  PathsWithMethod,
  Readable,
  RequiredKeysOf,
  ResponseObjectMap,
  SuccessMapBodies,
  Writable,
} from "./helpers.js";

// The client declares the helper types in `./helpers.js`, published as
// `openapi-typesafe-fetch/helpers`, and `openapi-typesafe-helpers` re-exports them: one
// declaration, so generic code may mix the names of both packages. Types inferred from the
// client print them by that path, which a library that uses the client can import, also under
// pnpm and Yarn PnP (ADR-034). They are not exported here, as in openapi-fetch: a project that
// writes `export type * from` the client next to its own `ErrorResponse` fails with TS2308. This
// file has no `export { … }` either, so its other top-level types stay importable from
// `openapi-typesafe-fetch/src/index.js`, as openapi-fetch's are (`InitParam`).

/** Options for each client instance */
export interface ClientOptions extends Omit<RequestInit, "headers"> {
  /** set the common root URL for all API requests */
  baseUrl?: string | undefined;
  /** custom fetch (defaults to globalThis.fetch) */
  fetch?: ((input: Request) => Promise<Response>) | undefined;
  /** custom Request (defaults to globalThis.Request) */
  Request?: typeof Request | undefined;
  /**
   * The `FormData` class of the `Request` implementation (defaults to globalThis.FormData). A
   * FormData body of another class, also the one the client builds for a multipart body, is sent
   * as a copy of this class.
   */
  FormData?: typeof FormData | undefined;
  /** global querySerializer */
  querySerializer?: QuerySerializer<unknown> | QuerySerializerOptions | undefined;
  /** global bodySerializer */
  bodySerializer?: BodySerializer<unknown> | undefined;
  /** global pathSerializer */
  pathSerializer?: PathSerializer | undefined;
  headers?: HeadersOptions | undefined;
  /**
   * RequestInit extension object to pass as 2nd argument to fetch when supported (defaults to
   * undefined)
   */
  requestInitExt?: Record<string, unknown> | undefined;
}

/**
 * `ClientOptions` for a Fetch API implementation with its own types, such as the `undici` package
 * (upstream #2562). TypeScript cannot relate its `Request` and `Response` to the DOM lib's
 * (`duplex`, `RequestDestination`, `BodyInit` differ), so only what the client needs is checked: a
 * `fetch` that returns a promise and a `Request` class that takes a URL. Pass the `fetch` and the
 * `Request` of the same implementation; middleware and results still use the DOM types. The
 * `createClient` overload with `ClientOptions` comes first, so an inline `fetch` gets a typed
 * `Request` input.
 */
export interface CustomFetchClientOptions
  extends Omit<ClientOptions, "fetch" | "Request" | "FormData"> {
  /** `fetch` of another implementation (for example `fetch` from `undici`) */
  fetch?: ((input: never, init?: never) => PromiseLike<object>) | undefined;
  /** `Request` of the same implementation (for example `Request` from `undici`) */
  Request?: (new (input: string, init: never) => object) | undefined;
  /** `FormData` of the same implementation (for example `FormData` from `undici`) */
  FormData?: (new () => object) | undefined;
}

/** A header value: `null` removes it, `undefined` sends nothing, an array sends its items. */
type HeaderValue = string | number | boolean | (string | number | boolean)[] | null | undefined;

/**
 * Headers: a `Headers` object, a record, or any iterable of `[name, value]` pairs, such as an
 * array, a `Map` or `map.entries()`. Each form takes the same values (`HeaderValue`).
 */
export type HeadersOptions =
  | Required<RequestInit>["headers"]
  | Record<string, HeaderValue>
  | Iterable<readonly [string, HeaderValue]>;

export type QuerySerializer<T> = (
  // biome-ignore lint/suspicious/noExplicitAny: T["parameters"]["query"] needs an any constraint
  query: T extends { parameters: any }
    ? NonNullable<T["parameters"]["query"]>
    : Record<string, unknown>,
) => string;

/**
 * Each option may be `undefined`, which counts as left out, so a wrapper can pass its own optional
 * option on under `exactOptionalPropertyTypes` (`{ array: { explode: options.explode } }`).
 * @see https://swagger.io/docs/specification/serialization/#query
 */
export type QuerySerializerOptions = {
  /**
   * Set serialization for arrays.
   * @see https://swagger.io/docs/specification/serialization/#query
   */
  array?:
    | {
        /** default: "form" */
        style?: "form" | "spaceDelimited" | "pipeDelimited" | undefined;
        /** default: true for "form", false for the other styles (OpenAPI) */
        explode?: boolean | undefined;
      }
    | undefined;
  /**
   * Set serialization for objects.
   * @see https://swagger.io/docs/specification/serialization/#query
   */
  object?:
    | {
        /** default: "deepObject" */
        style?: "form" | "deepObject" | undefined;
        /** default: true */
        explode?: boolean | undefined;
      }
    | undefined;
  /**
   * The `allowReserved` keyword specifies whether the reserved characters
   * `:/?#[]@!$&'()*+,;=` in parameter values are allowed to be sent as they
   * are, or should be percent-encoded. By default, allowReserved is `false`,
   * and reserved characters are percent-encoded.
   * @see https://swagger.io/docs/specification/serialization/#query
   */
  allowReserved?: boolean | undefined;
};

// The result is the fetch body; openapi-fetch types it as `any` (ADR-030).
// biome-ignore lint/suspicious/noExplicitAny: openapi-fetch's type, kept for parity
export type BodySerializer<T> = (body: OperationRequestBodyContent<T>) => any;

export type PathSerializer = (pathname: string, pathParams: Record<string, unknown>) => string;

type BodyType<T = unknown> = {
  json: T;
  text: Awaited<ReturnType<Response["text"]>>;
  blob: Awaited<ReturnType<Response["blob"]>>;
  arrayBuffer: Awaited<ReturnType<Response["arrayBuffer"]>>;
  stream: Response["body"];
};
export type ParseAs = keyof BodyType;
/**
 * The data of a success body `T` read with the `parseAs` of `Options`. Each value it may have gives
 * its body, and `undefined` or a left-out `parseAs` is the default `"json"`, as at runtime: a
 * wrapper that passes on `parseAs?: "text"` gets `string | T`, not `T` only. Options without
 * `parseAs`, or whose `parseAs` may be any value (the declared init type, as for a call without
 * options), give `T`, as in openapi-fetch; each member of a union of options gives its own data.
 * It distributes over `Options`, as openapi-fetch's does: TypeScript reads a deferred
 * distributive type through the constraint of its check type, so the options of a generic call
 * whose `parseAs` is known (a wrapper's `FetchOptions` of a generic path with `parseAs: "text"`)
 * give that body. Options that are a type parameter (`Init extends FetchOptions<…>`) may be any
 * subtype of their constraint, also one that sets `parseAs: "text"`, and TypeScript reads the
 * first branch too when such a subtype fits the check: so options that always have a `parseAs`
 * are checked first, and a generic init gives every body its `parseAs` may pick, not `T` only.
 * The extends type infers the options instead of naming them: `RequiredParseAs` alone fits no
 * subtype of an init with required parameters, and TypeScript relates two of these types (a
 * wrapper's declared response, ADR-030) only when their extends types are the same, which a
 * type parameter in it would break. The `infer` costs no relation: TypeScript relates a type to
 * a conditional type through its branches only when they do not use its check type, and these do.
 */
export type ParseAsResponse<T, Options> = Options extends RequiredParseAs & infer _Options
  ? BodyType<T>[ParseAsValue<ParseAsValues<Options>>]
  : BodyType<T>[ParseAsKey<Options>];

/**
 * The key of `BodyType` that the options `Options` read the body with. A conditional type of its
 * own, inside the index: one in the branch of `ParseAsResponse` that picked `T` would be read
 * through both of its branches while TypeScript reads the constraint above, as `never` fits any
 * check type, so a generic `parseAs: "text"` gave the JSON body too.
 */
type ParseAsKey<Options> = [MissingParseAsValues<Options>] extends [never]
  ? "json"
  : ParseAsValue<ParseAsValues<Options>>;

/**
 * The `parseAs` values that `Options` may have; `undefined` when it may be left out. One
 * conditional type, not a union: `BodyType<T>` indexed by a union of generic keys is read as the
 * intersection of their bodies when another type is checked against it. `any` options give `any`,
 * so their data is `any`, as in openapi-fetch: a caller that passes an `any` init (as the generic
 * hooks of openapi-typesafe-react-query do) returns it as the data type it declares. A `parseAs`
 * that is `any` (read from an untyped config) gives `any` too: it fits every value check below,
 * so it gave no value, and the data was `never`, while the client returns the parsed body. The
 * branch is `any` itself, not `Options`: a type parameter there stops TypeScript relating the data
 * of a generic call to a wrapper's (ADR-030).
 */
type ParseAsValues<Options> = Options extends unknown
  ? IsAny<Options | ParseAsMember<Options>> extends true
    ? // biome-ignore lint/suspicious/noExplicitAny: any options give any data, as in openapi-fetch
      any
    :
        | (Options extends RequiredParseAs ? never : undefined)
        | { [Value in ParseAs]: Options extends WithoutParseAs<Value> ? never : Value }[ParseAs]
  : never;

/** The type of the `parseAs` of `Options`; `unknown` for options without one, `never` for none. */
type ParseAsMember<Options> = Options extends { parseAs?: infer Value } ? Value : never;

/**
 * The `parseAs` values that the options `Options` (one member of a union) cannot have, as
 * `ParseAsValues` reads them.
 */
type MissingParseAsValues<Options> =
  | ([Options] extends [RequiredParseAs] ? undefined : never)
  | { [Value in ParseAs]: [Options] extends [WithoutParseAs<Value>] ? Value : never }[ParseAs];

/** Options that always have a `parseAs`. */
type RequiredParseAs = { parseAs: ParseAs };

/**
 * Options that cannot have the `parseAs` value `Value`: `undefined` options, or options whose
 * `parseAs` (if any) leaves it out. Each
 * check takes `Options` as its checked type and a fixed type here, so TypeScript relates the
 * data of a generic call to a wrapper's (ADR-030); one union of these types instead would let
 * TypeScript split `parseAs?: ParseAs` into its values and match each one. The `object` keeps
 * options without `parseAs` (`{ headers }`) from failing as a weak type.
 */
type WithoutParseAs<Value extends ParseAs> =
  undefined | (object & { parseAs?: Exclude<ParseAs, Value> | undefined });

/** How a `parseAs` value reads the body, for each member of a union; `undefined` reads JSON. */
type ParseAsValue<Value> = Value extends ParseAs ? Value : "json";

export interface DefaultParamsOption {
  params?: { query?: Record<string, unknown> | undefined } | undefined;
}

export type ParamsOption<T> = T extends {
  parameters: unknown;
}
  ? RequiredKeysOf<T["parameters"]> extends never
    ? { params?: T["parameters"] | undefined }
    : { params: T["parameters"] }
  : DefaultParamsOption;

/** `true` for `any`: the operation of `createClient<any>()`, which says nothing about its body. */
type IsAny<T> = 0 extends 1 & T ? true : false;

// Writable<T> strips $Read markers (readOnly properties excluded from request body).
// An `any` operation is checked first: a conditional type on `any` takes both branches, which
// gave `{ body?: never } | { body: any }` and so a required init (upstream #2526).
export type RequestBodyOption<T> =
  IsAny<T> extends true
    ? // biome-ignore lint/suspicious/noExplicitAny: an any schema takes any body (upstream #2526)
      { body?: any }
    : Writable<OperationRequestBodyContent<T>> extends never
      ? { body?: never }
      : IsOperationRequestBodyOptional<T> extends true
        ? { body?: Writable<OperationRequestBodyContent<T>> }
        : { body: Writable<OperationRequestBodyContent<T>> };

/**
 * The init of a call to the operation `T`; for a union of operations, the union of their inits. It
 * distributes so that the client's init type and a wrapper's `FetchOptions` of a generic path are
 * the same type, which TypeScript can relate: an alias that distributed only inside the client
 * gave a conditional type no `FetchOptions` argument was assignable to (TS2345). The operations
 * of a union are not merged into one deep init type, which gave TS2589 on hundreds of paths
 * (upstream #1882).
 * Only the options that depend on the operation distribute; the others stay outside the
 * conditional type. While `request()` has not fixed its method, TypeScript reads the init's
 * contextual type through the constraints of the method and the path, and stops after ten nested
 * instantiations of one conditional type: with every option inside it, `parseAs: "text"` had no
 * contextual type, widened to `string`, and the init fell back to its constraint (`data` the JSON
 * body). `FetchOptions<never>` is still `never`.
 */
export type FetchOptions<T> = (T extends unknown ? OperationRequestOptions<T> : never) &
  SharedRequestOptions &
  Omit<RequestInit, "body" | "headers">;

// Readable<T> strips $Write markers (writeOnly properties excluded from response)
export type FetchResponse<
  // biome-ignore lint/suspicious/noExplicitAny: unknown rejects the generated interfaces
  T extends Record<string | number, any>,
  Options,
  Media extends MediaType,
> =
  | {
      data: ParseAsResponse<SuccessData<T, Media>, Options>;
      error?: never;
      response: Response;
    }
  | {
      data?: never;
      error: ErrorData<T, Media>;
      response: Response;
    };

/**
 * The data of a success response of the operation `T`, read by the rule of `IsAny`
 * (`openapi-typesafe-fetch/helpers`): `any` for an `any` operation, the bodies of a concrete one,
 * `unknown` for an operation that a constraint leaves open. Not openapi-fetch's
 * `Readable<SuccessResponse<ResponseObjectMap<T>, Media>>`: with that shape the data and the error
 * of a generic path of generic paths (`Paths extends Record<string, Record<HttpMethod, {}>>`, as
 * openapi-react-query has) fit a `number`. So generic code types them by `FetchResponse`, not by
 * `SuccessResponse` or `ErrorResponse`.
 * The check `T extends never` is for a generic `T` only: no operation fits it, and `never` gives
 * `never` in both branches. While `T` is generic the check is deferred, and TypeScript reads a
 * deferred conditional type as the union of its branches, so its `unknown` ends the comparison of
 * a generic path of generic paths. Without it, `Readable` and `ParseAsResponse` around the bodies
 * took that comparison past ten levels, which TypeScript takes as related, and `error` fit a
 * `number`.
 */
type SuccessData<T, Media extends MediaType> =
  IsAnyResponseMap<ResponseObjectMap<T>> extends true
    ? // biome-ignore lint/suspicious/noExplicitAny: an any map gives any (createClient<any>)
      any
    : T extends never
      ? unknown
      : Readable<SuccessMapBodies<ResponseObjectMap<T>, Media>>;

/** The error of the operation `T`, read as `SuccessData`. */
type ErrorData<T, Media extends MediaType> =
  IsAnyResponseMap<ResponseObjectMap<T>> extends true
    ? // biome-ignore lint/suspicious/noExplicitAny: an any map gives any (createClient<any>)
      any
    : T extends never
      ? unknown
      : Readable<ErrorMapBodies<ResponseObjectMap<T>, Media>>;

export type RequestOptions<T> = OperationRequestOptions<T> & SharedRequestOptions;

/** The options of a call that depend on its operation `T`. */
type OperationRequestOptions<T> = ParamsOption<T> &
  RequestBodyOption<T> & {
    querySerializer?: QuerySerializer<T> | QuerySerializerOptions | undefined;
    bodySerializer?: BodySerializer<T> | undefined;
  };

/** The options of a call that are the same for every operation. */
type SharedRequestOptions = {
  baseUrl?: string | undefined;
  pathSerializer?: PathSerializer | undefined;
  parseAs?: ParseAs | undefined;
  fetch?: ClientOptions["fetch"];
  headers?: HeadersOptions | undefined;
  middleware?: Middleware[] | undefined;
};

export type MergedOptions<T = unknown> = {
  baseUrl: string;
  parseAs: ParseAs;
  querySerializer: QuerySerializer<T>;
  bodySerializer: BodySerializer<T>;
  pathSerializer: PathSerializer;
  fetch: typeof globalThis.fetch;
};

export interface MiddlewareRequestParams {
  query?: Record<string, unknown>;
  header?: Record<string, unknown>;
  path?: Record<string, unknown>;
  cookie?: Record<string, unknown>;
}

export interface MiddlewareCallbackParams {
  /** Current Request object */
  request: Request;
  /** The original OpenAPI schema path (including curly braces) */
  readonly schemaPath: string;
  /** OpenAPI parameters as provided from openapi-typesafe-fetch */
  readonly params: MiddlewareRequestParams;
  /** Unique ID for this request */
  readonly id: string;
  /** The options of this request after merging the client and request options (read-only) */
  readonly options: MergedOptions;
}

type MiddlewareOnRequest = (
  options: MiddlewareCallbackParams,
) => void | Request | Response | undefined | Promise<Request | Response | undefined | void>;
type MiddlewareOnResponse = (
  options: MiddlewareCallbackParams & { response: Response },
) => void | Response | undefined | Promise<Response | undefined | void>;
type MiddlewareOnError = (
  options: MiddlewareCallbackParams & { error: unknown },
) => void | Response | Error | Promise<void | Response | Error>;

export type Middleware =
  | {
      onRequest: MiddlewareOnRequest;
      onResponse?: MiddlewareOnResponse;
      onError?: MiddlewareOnError;
    }
  | {
      onRequest?: MiddlewareOnRequest;
      onResponse: MiddlewareOnResponse;
      onError?: MiddlewareOnError;
    }
  | {
      onRequest?: MiddlewareOnRequest;
      onResponse?: MiddlewareOnResponse;
      onError: MiddlewareOnError;
    };

/**
 * This type helper makes the 2nd function param required if params/requestBody are required;
 * otherwise, optional. `Location` is any key: with `Paths extends {}` a method is not known to be a
 * key of `Paths[Path]` (upstream #2267). For a union of operations, the union of their inits: one
 * deep type of every init gave TS2589 on hundreds of paths (upstream #1882).
 */
export type MaybeOptionalInit<Params, Location extends PropertyKey> = OperationInits<
  FilterKeys<Params, Location>
>;

/**
 * The inits of the operations, and `undefined` only when none of them requires anything. One
 * operation's init is `undefined` too when nothing in it is required, as in openapi-fetch. For a
 * union of operations (a union of paths, or `Parameters<typeof client.request>`), `undefined`
 * would make the whole init optional, although a call to one of the paths sends the init it gets,
 * and a path parameter left out stays `{id}` in the URL.
 * One conditional type, as openapi-fetch's, not a union with a conditional `undefined`: while the
 * operation is generic, a union made `FetchResponse` distribute over its members, so the `data` of
 * a generic wrapper's call no longer related to `FetchResponse<Paths[Path][Method], Init, Media>`.
 * Its check type is not a type parameter, so TypeScript takes a `FetchOptions` of a generic path
 * for it when that type fits both branches. `FetchOptions` itself makes one init per operation:
 * while the path is generic it stays an alias, not an `infer` type, which TypeScript reads as
 * `unknown`, so the init stays the contextual type of an argument and a literal such as
 * `"available"` keeps its type (swr-openapi's `Exact<Init>` checks).
 */
type OperationInits<Operation> =
  RequiredKeysOf<FetchOptions<Operation>> extends never
    ? FetchOptions<Operation> | undefined
    : FetchOptions<Operation>;

// The final init param to accept.
// - Determines if the param is optional or not.
// - Performs arbitrary [key: string] addition.
// Note: the addition MUST happen after all the inference happens (otherwise TS can’t infer if
// init is required or not).
// - The condition is openapi-fetch's. TypeScript relates two conditional types only when their
//   `extends` types are the same and their check types relate, so a client type written against
//   openapi-fetch's `InitParam` (a wrapper, a cast) accepted this client only with this condition.
//   A union of inits is required through `MaybeOptionalInit`, which then leaves out `undefined`.
// - The addition is a named alias: written out in both branches, TypeScript gave `never` for
//   `Parameters` of the methods.
type InitParam<Init> =
  RequiredKeysOf<Init> extends never ? [WithAnyKeys<Init>?] : [WithAnyKeys<Init>];

/** The init with any other key (`[key: string]: unknown`), added after inference. */
type WithAnyKeys<Init> = Init & { [key: string]: unknown };

/**
 * The operation of `Method` on `Path`, for the declared types of a wrapper that is generic in its
 * path: `FetchResponse<PathOperation<paths, P, "get">, Init, MediaType>["data"]`. For a union of
 * paths or methods, the union of their operations; a method a path lacks (`put?: never`) adds none.
 *
 * Not `Paths[Path][Method]`: `Paths` is only `{}`, because the generated `interface paths` has no
 * index signature and failed a `Record<string, …>` constraint with TS2344 (upstream #2267), so
 * TypeScript does not know `Method` is a key.
 * `NonNullable` (`& {}`) changes no operation, but gives the checked type a constraint while
 * `Paths` is generic too: `FilterKeys` of a path of `Paths extends {}` has none, so TypeScript
 * found no constraint for the response types of the operation and related them to any type (a
 * library generic in `Paths` could assign `data` and `error` to a `number`).
 */
export type PathOperation<Paths, Path, Method> = Extract<
  NonNullable<FilterKeys<PathItem<Paths, Path>, Method>>,
  // biome-ignore lint/suspicious/noExplicitAny: unknown rejects the generated interfaces
  Record<string | number, any>
>;

/**
 * The path item of each path of `Path`. Not `Paths[Path & keyof Paths]`: with template keys
 * (`--path-params-as-types`), `/apps/${string}` intersected with the keys is every key it
 * overlaps, such as `/apps/${string}/logs/${number}`, so a call to one path got the responses of
 * the others too once the responses distribute over the operations.
 */
type PathItem<Paths, Path> = Path extends keyof Paths ? Paths[Path] : never;

export type ClientMethod<Paths extends {}, Method extends HttpMethod, Media extends MediaType> = <
  Path extends PathsWithMethod<Paths, Method>,
  Init extends MaybeOptionalInit<Paths[Path], Method>,
>(
  url: Path,
  ...init: InitParam<Init>
) => Promise<FetchResponse<PathOperation<Paths, Path, Method>, Init, Media>>;

export type ClientRequestMethod<Paths extends {}, Media extends MediaType> = <
  Method extends HttpMethod,
  Path extends PathsWithMethod<Paths, Method>,
  Init extends MaybeOptionalInit<Paths[Path], Method>,
>(
  method: Method,
  url: Path,
  ...init: InitParam<Init>
) => Promise<FetchResponse<PathOperation<Paths, Path, Method>, Init, Media>>;

// Only HTTP method keys become calls: `parameters` and `additionalOperations` are not methods.
// They are left out by `Pick`, which keeps the `?` of a method, not by the key remapping: that is
// openapi-fetch's, and TypeScript relates two generic mapped types only when their key remappings
// are the same, so a path-based client type written like openapi-fetch's failed a cast (TS2352).
export type ClientForPath<
  // biome-ignore lint/suspicious/noExplicitAny: unknown rejects the generated interfaces
  PathInfo extends Record<string | number, any>,
  Media extends MediaType,
> = PathMethodCalls<Pick<PathInfo, HttpMethod & keyof PathInfo>, Media>;

// biome-ignore lint/suspicious/noExplicitAny: unknown rejects the generated interfaces
type PathMethodCalls<PathInfo extends Record<string | number, any>, Media extends MediaType> = {
  [Method in keyof PathInfo as Uppercase<string & Method>]: <
    Init extends MaybeOptionalInit<PathInfo, Method>,
  >(
    ...init: InitParam<Init>
  ) => Promise<FetchResponse<PathInfo[Method], Init, Media>>;
};

export interface Client<Paths extends {}, Media extends MediaType = MediaType> {
  /**
   * The `baseUrl` of `createClient`, without a trailing slash; empty when none was given. A
   * request's own `baseUrl` replaces it for that request.
   */
  readonly baseUrl: string;
  request: ClientRequestMethod<Paths, Media>;
  /** Call a GET endpoint */
  GET: ClientMethod<Paths, "get", Media>;
  /** Call a PUT endpoint */
  PUT: ClientMethod<Paths, "put", Media>;
  /** Call a POST endpoint */
  POST: ClientMethod<Paths, "post", Media>;
  /** Call a DELETE endpoint */
  DELETE: ClientMethod<Paths, "delete", Media>;
  /** Call a OPTIONS endpoint */
  OPTIONS: ClientMethod<Paths, "options", Media>;
  /** Call a HEAD endpoint */
  HEAD: ClientMethod<Paths, "head", Media>;
  /** Call a PATCH endpoint */
  PATCH: ClientMethod<Paths, "patch", Media>;
  /** Call a TRACE endpoint */
  TRACE: ClientMethod<Paths, "trace", Media>;
  /** Call a QUERY endpoint (OpenAPI 3.2) */
  QUERY: ClientMethod<Paths, "query", Media>;
  /** Register middleware */
  use(...middleware: Middleware[]): void;
  /** Unregister middleware */
  eject(...middleware: Middleware[]): void;
}

export type ClientPathsWithMethod<
  // biome-ignore lint/suspicious/noExplicitAny: matches a client of any paths, as in openapi-fetch
  CreatedClient extends Client<any, any>,
  Method extends HttpMethod,
> =
  CreatedClient extends Client<infer Paths, infer _Media> ? PathsWithMethod<Paths, Method> : never;

export type MethodResponse<
  // biome-ignore lint/suspicious/noExplicitAny: matches a client of any paths, as in openapi-fetch
  CreatedClient extends Client<any, any>,
  Method extends HttpMethod,
  Path extends ClientPathsWithMethod<CreatedClient, Method>,
  Options = {},
> =
  CreatedClient extends Client<
    // biome-ignore lint/suspicious/noExplicitAny: unknown rejects the generated interfaces
    infer Paths extends { [key: string]: any },
    infer Media extends MediaType
  >
    ? NonNullable<FetchResponse<Paths[Path][Method], Options, Media>["data"]>
    : never;

export default function createClient<Paths extends {}, Media extends MediaType = MediaType>(
  clientOptions?: ClientOptions,
): Client<Paths, Media>;
export default function createClient<Paths extends {}, Media extends MediaType = MediaType>(
  clientOptions?: CustomFetchClientOptions,
): Client<Paths, Media>;

export type PathBasedClient<
  // biome-ignore lint/suspicious/noExplicitAny: unknown rejects the generated interfaces
  Paths extends Record<string | number, any>,
  Media extends MediaType = MediaType,
> = {
  [Path in keyof Paths]: ClientForPath<Paths[Path], Media>;
};

export declare function wrapAsPathBasedClient<
  Paths extends {},
  Media extends MediaType = MediaType,
>(client: Client<Paths, Media>): PathBasedClient<Paths, Media>;

export declare function createPathBasedClient<
  Paths extends {},
  Media extends MediaType = MediaType,
>(clientOptions?: ClientOptions): PathBasedClient<Paths, Media>;
export declare function createPathBasedClient<
  Paths extends {},
  Media extends MediaType = MediaType,
>(clientOptions?: CustomFetchClientOptions): PathBasedClient<Paths, Media>;

/** Serialize primitive params to string */
export declare function serializePrimitiveParam(
  name: string,
  value: string,
  options?: { allowReserved?: boolean },
): string;

/** Serialize object param to string */
export declare function serializeObjectParam(
  name: string,
  value: Record<string, unknown>,
  options: {
    style: "simple" | "label" | "matrix" | "form" | "deepObject";
    explode: boolean;
    allowReserved?: boolean;
  },
): string;

/** Serialize array param to string */
export declare function serializeArrayParam(
  name: string,
  value: unknown[],
  options: {
    style: "simple" | "label" | "matrix" | "form" | "spaceDelimited" | "pipeDelimited";
    explode: boolean;
    allowReserved?: boolean;
  },
): string;

/** Serialize query params to string */
export declare function createQuerySerializer<T = unknown>(
  options?: QuerySerializerOptions,
): (queryParams: T) => string;

/**
 * Handle different OpenAPI 3.x serialization styles
 * @type {import("./index.js").defaultPathSerializer}
 * @see https://swagger.io/docs/specification/serialization/#path
 */
export declare function defaultPathSerializer(
  pathname: string,
  pathParams: Record<string, unknown>,
): string;

/**
 * Bodies that `fetch` sends as they are, so `defaultBodySerializer` returns them unchanged. A
 * stream is a `ReadableStream` or an async iterable, such as a Node.js `Readable`.
 */
type RawRequestBody =
  | FormData
  | Blob
  | URLSearchParams
  | ArrayBuffer
  | ArrayBufferView
  | ReadableStream
  | AsyncIterable<unknown>;

/**
 * The result of `defaultBodySerializer` for a body of type `Body`: the body itself when it is raw,
 * `undefined` for `undefined` (`JSON.stringify` gives it back), `ObjectResult` for an object, and a
 * string otherwise. `unknown` (and `any`) may be any of these.
 */
type SerializedBody<Body, ObjectResult> = unknown extends Body
  ? RawRequestBody | string | FormData | undefined
  : Body extends RawRequestBody
    ? Body
    : Body extends undefined
      ? undefined
      : Body extends object
        ? ObjectResult
        : string;

/**
 * Whether a lowercase `Content-Type` makes `defaultBodySerializer` turn an object into `FormData`:
 * `multipart/form-data`, with or without parameters, which spaces or tabs may come before (OWS,
 * RFC 9110, section 8.3.1).
 */
type IsMultipartMediaType<ContentType extends string> =
  ContentType extends `multipart/form-data${infer Rest}`
    ? TrimmedStart<Rest> extends "" | `;${string}`
      ? true
      : false
    : false;

/** `Headers` drops the spaces and tabs in front of a value before the media type is read. */
type TrimmedStart<Text extends string> = Text extends ` ${infer Rest}` | `\t${infer Rest}`
  ? TrimmedStart<Rest>
  : Text;

/**
 * The `Content-Type` of headers written as a record, in any letter case of the name: `never` when
 * the record has none, `unknown` when the type does not tell (`Headers`, pairs, a string record).
 */
type ContentTypeOf<GivenHeaders> = GivenHeaders extends undefined
  ? never
  : GivenHeaders extends readonly unknown[] | { get(name: string): unknown }
    ? unknown
    : string extends keyof GivenHeaders
      ? unknown
      : ContentTypeEntries<GivenHeaders>[keyof GivenHeaders];

/** For each entry of a header record: its value when it is the `Content-Type`, else `never`. */
type ContentTypeEntries<Record> = { [Name in keyof Record]: ContentTypeEntry<Name, Record[Name]> };

/** The value of a header record entry when its name is `Content-Type` in any letter case. */
type ContentTypeEntry<Name, Value> =
  Lowercase<Name & string> extends "content-type" ? Value : never;

/**
 * What an object becomes with a `Content-Type` of type `ContentType`: `FormData` for a multipart
 * one, a string for any other one or for none, and either when the type is not a literal.
 */
type ObjectBodyResult<ContentType> = [ContentType] extends [never]
  ? string
  : ContentType extends null | undefined
    ? string
    : ContentType extends string
      ? string extends ContentType
        ? string | FormData
        : IsMultipartMediaType<Lowercase<TrimmedStart<ContentType>>> extends true
          ? FormData
          : string
      : string | FormData;

/**
 * Serialize a request body. A raw body (`FormData`, `Blob`, `URLSearchParams`, `ArrayBuffer`, a
 * typed array) is returned as it is. With `headers`: a form `Content-Type` gives URL-encoded form
 * data, a `multipart/form-data` one turns an object into `FormData`, and another non-JSON one keeps
 * a string as it is. Anything else is JSON. Without `headers` an object can only become JSON.
 * Headers written as a record literal tell the result type of an object body: `FormData` for a
 * multipart `Content-Type`, `string` for another one or none. Other headers: `string | FormData`.
 */
export declare function defaultBodySerializer<T>(body: T): SerializedBody<T, string>;
export declare function defaultBodySerializer<
  T,
  const GivenHeaders extends HeadersOptions | undefined,
>(body: T, headers: GivenHeaders): SerializedBody<T, ObjectBodyResult<ContentTypeOf<GivenHeaders>>>;

/** Construct URL string from baseUrl and handle path and query params */
export declare function createFinalURL<O>(
  pathname: string,
  options: {
    baseUrl: string;
    params: {
      query?: Record<string, unknown>;
      path?: Record<string, unknown>;
    };
    querySerializer: QuerySerializer<O>;
    pathSerializer: PathSerializer;
  },
): string;

/** Merge headers a and b, with b taking priority */
export declare function mergeHeaders(...allHeaders: (HeadersOptions | undefined)[]): Headers;

/** Remove trailing slash from url */
export declare function removeTrailingSlash(url: string): string;

/**
 * Return a new ID, unique within the process: the request `id` that middleware callbacks get.
 * It comes from a counter shared by all clients, not from `Math.random()`; the name is upstream's.
 */
export declare function randomID(): string;
