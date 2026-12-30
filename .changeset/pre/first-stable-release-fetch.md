---
"openapi-typesafe-fetch": major
---

First stable release of openapi-typesafe-fetch, the successor of openapi-fetch 0.17 with the same
API: change the import from `openapi-fetch`. A library that imports `openapi-fetch` itself, such as
swr-openapi, needs it aliased to this package
([how](https://openapi-typesafe.github.io/openapi-typesafe/fetch/#libraries-built-on-openapi-fetch)). From 1.0 the package follows semver.

Changes that can need work when you move from openapi-fetch 0.17:

**Install**

- `engines.node` is `>=22` (server code; browsers are not affected).
- The client and the hooks no longer install `openapi-typesafe-helpers`; openapi-fetch and
  openapi-react-query installed `openapi-typescript-helpers`. Code that imports it without listing
  it fails with TS2307: add `openapi-typesafe-helpers` to the dependencies, or import the types
  from `openapi-typesafe-fetch/helpers`. The migration tool reports such an import.

**Request bodies**

- `Blob`, `File`, `ArrayBuffer`, typed array, `URLSearchParams`, `ReadableStream` and Node.js
  `Readable` bodies are sent as they are; they were JSON-encoded, most of them to `{}`.
- An object body with `Content-Type: multipart/form-data` is sent as `FormData`, not JSON.
- A string body is sent as is, without JSON quotes, unless its `Content-Type` is `application/json`
  or a `+json` type; line-based JSON types such as `application/x-ndjson` send it as is too
  (upstream [#2555](https://github.com/openapi-ts/openapi-typescript/issues/2555), [#2382](https://github.com/openapi-ts/openapi-typescript/issues/2382)).
- An `application/x-www-form-urlencoded` body leaves out `null` and `undefined` fields
  (`a=1&b=null&c=undefined` is now `a=1`), and is sent as a form also when the `Content-Type` has
  parameters such as `; charset=utf-8`; it was sent as JSON then. If your server reads the text
  `null`, pass it as a string.
- An object in a field of a form or multipart body, or an object or array inside an array field,
  throws; write a `bodySerializer` for it.

**Parameters and headers**

- A `Date` is sent as ISO 8601 (`toISOString()`) in every query and path style, in
  `params.header` and in form fields. It was a local time text (`String(date)`) in a header
  parameter, in an `application/x-www-form-urlencoded` body and in a query array or object with
  `explode: false`; on its own in the query or the path it was left out (`/items/{id}` became
  `/items/`); in an exploded query array or object it threw. Format it yourself if your server
  reads another format.
- An array in `params.header` is sent as `a,b` (it was `a, b`) and an object as `role,admin` (it
  was `[object Object]`), the `simple` style that OpenAPI has for headers.
- `null` and `undefined` items and members of array and object parameters are left out in every
  style (`ids=1,null` and `filter=owner,undefined` were sent).
- A nested array or object in a query parameter with `explode: false`, in a path parameter or in
  `params.header` throws before the request; it was sent flattened or as `[object Object]`. Write a
  `querySerializer` or `pathSerializer`, or format the header yourself.
- `array` and `object` options of `querySerializer` that name only `style` or only `explode`, which
  the types of openapi-fetch did not allow but JavaScript could pass: `style: "pipeDelimited"` or
  `"spaceDelimited"` alone sends `id=3|4|5` or `id=3%204%205` (the style was ignored), and a request's field left out
  takes the client's value, not the default. Give both fields to choose the format yourself.
- A request header given as an array replaces the client's header of that name, as a string does;
  it was added to it. To send both values, list both in the request.
- Query parameter names and object keys are percent-encoded like values (`[ ] $ : @ ,` stay in
  names, not in object keys).
- A path parameter that makes a `.` or `..` segment, or a request URL that starts with `//` (an
  empty first path parameter without a `baseUrl` that names a host), rejects
  before `fetch` is called (upstream [#2483](https://github.com/openapi-ts/openapi-typescript/issues/2483)),
  with an error that names the path template, not the URL or the values.
- A path that already has a query string gets `&` before `params.query`, not a second `?`.

**Responses**

- An error body is parsed as JSON only when its `Content-Type` is a JSON media type (`json` or a
  `+json` suffix), or when it has no `Content-Type` and is JSON. Any other error body is the text:
  a `text/plain` body `429` was the number `429`. The `error` type follows: a `string` for a
  non-JSON media type, the schema or a `string` for a media range such as `*/*`. A test double
  `new Response(JSON.stringify(error), { status: 400 })` has the type `text/plain`: use
  `Response.json(error, { status: 400 })`.
- A successful response without a body read with `parseAs: "text"`, `"blob"`, `"arrayBuffer"` or
  `"stream"` gives `""`, an empty `Blob` or `ArrayBuffer`, or `response.body` (`null` for a 204), as
  its type says; a 204, a `HEAD` or a `Content-Length: 0` gave `undefined`. Check `response.status`
  if you tested `data === undefined`. With the default `parseAs` it is still `undefined`.
- A custom `fetch` must return a `Response` of any realm or Fetch implementation: an object
  without `ok`, `status`, `headers` and `text()`, such as a hand-written test double, throws
  `fetch: must return new Response()`, as such a result of middleware does. Return
  `new Response(body, init)` from a test double.

**Types**

- `defaultBodySerializer` declares its real return type instead of `string`; check
  `typeof result === "string"` where you used the result as a string.
- `FetchOptions` of a union of operations is the union of each operation's init: an init that
  mixes the parameters of one operation with the body of another no longer compiles.
- `HttpMethod` includes `"query"`: a hand-written `Record<HttpMethod, …>` needs a `query` entry.
- `Client<paths>` has a `QUERY()` method: an object written by hand with that type, such as a
  fake client in tests, needs a `QUERY` member (TS2741).
- `ReturnType`, `Parameters` and `vi.spyOn` of a client method (`typeof client.GET`) give the
  types of a call, where openapi-fetch gave `any` or `never` for the generated `interface paths`: a test
  double's result needs a `response`, and its `error` must fit the operations' error type.
- A tuple in the schema (`[number, number]`) is a tuple in the types of `body` and `data`; it became
  an array there, so a body with a plain `number[]` no longer compiles.
- In code generic in its operation or its paths (`Op extends { responses: any }`), response types
  such as `error` no longer fit any type: check the value before you use it, and name the types by
  `FetchResponse<…>["data"]` and `["error"]`. Callers still get the types of their operations.
