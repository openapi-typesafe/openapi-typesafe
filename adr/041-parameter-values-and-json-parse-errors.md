# ADR-041: Parameter values and JSON parse errors (audit finding F7)

- Status: Accepted
- Date: 2026-11-08

## Context

The 1.0 audit (finding F7) ran the same requests through `openapi-typesafe-fetch` 1.0.0-rc.3 and
openapi-fetch 0.17 on Node.js 24, Bun 1.4.4 and Deno 2.9.6. Both clients behave the same here:

| Case | What was sent or returned |
| --- | --- |
| `query: { d: new Date(0) }` | `/echo`: a `Date` is an object, a `deepObject` without members, so nothing was sent |
| `query: { at: [new Date(0)] }`, or a `Date` in a `form` object | `String(date)`: `Thu Jan 01 1970 01:00:00 GMT+0100 (…)`, local time that servers do not parse |
| a `Date` path parameter | an empty segment, for the same reason as the query |
| `query: { a: "", e: {}, f: 0 }` | `?a=&&f=0`: the empty object gave an empty part, and `join("&")` kept its separator |
| `query: { a: [null, 1] }`, `{ o: { x: null, y: 1 } }` | stray separators: `null` items gave empty parts too |
| `200` with `Content-Type: text/plain`, no `parseAs` | `SyntaxError: Unexpected token 'h', "hello" is not valid JSON` |
| `200` with an HTML body (a proxy page) where JSON was expected | a bare `SyntaxError` that names neither the status nor the content type |
| `TRACE()` | Node.js: `TypeError: 'TRACE' HTTP method is unsupported.`; Deno: `TypeError: Method is forbidden`; Bun: the request is sent, the response body is empty |

The generated response types follow the media types: an operation with `text/plain: string` types
`data` as `string`, while the client parses every success body as JSON unless `parseAs` is set.

Drop-in compatibility with openapi-fetch is the product's core promise. Test doubles built with
`new Response(JSON.stringify(data))` are very common, and their `Content-Type` is
`text/plain;charset=UTF-8`; some real servers also send JSON as `text/plain`.

The client has no error classes of its own: it throws `Error` for invalid options and lets the
platform's errors (`TypeError`, `SyntaxError`) through.

The bundle was 8.66 kB against a budget of 8.75 kB.

## Decision

1. **Dates.** A `Date` parameter value is sent as `toISOString()` (ISO 8601, UTC): as a query
   value, as an item of an array in every array style, as a member of an object in every object
   style, and as a path parameter in every path style. A value counts as a `Date` when it has a
   `toISOString` method, so a `Date` from another realm counts too (the rule of ADR-030 for Fetch
   API objects). An invalid `Date` throws the platform's `RangeError`.
2. **Empty values.** A query parameter that serializes to nothing (`null`, `undefined`, an empty
   array, an empty object) is left out with its `&`. `serializeArrayParam` and
   `serializeObjectParam` return `""` for an empty array or object in every style, and an exploded
   array (`form`, `spaceDelimited`, `pipeDelimited`, `matrix`) or object leaves out its `null` and
   `undefined` items and members, as the top level always did. Unexploded styles and the `simple`
   and `label` array styles keep writing such items as text, as before.
3. **Response bodies keep openapi-fetch's default.** Without `parseAs`, every success body is
   parsed as JSON, whatever its `Content-Type`; a `text/*` body needs `parseAs: "text"`. Error
   bodies are parsed as JSON and stay text when they are not JSON, as before.
4. **Bodies that are not JSON.** When a success body must be JSON and is not, the client throws a
   `SyntaxError` with the message
   ``Response <status> (<Content-Type or "no Content-Type">) is not JSON; <hint>: "<first 100
   characters>"`` and the parser's error as `cause`. The hint is ``set `parseAs: "text"` `` for a
   `text/*` response and ``set `parseAs` `` otherwise. It stays a `SyntaxError`, so code that
   catches one still does.
5. **TRACE.** `TRACE()` stays (ADR-013, decision 5). The docs list what each platform does: it
   rejects in browsers (the Fetch standard forbids the method), Node.js and Deno, and in Bun 1.4 it
   is sent but the response body is always empty.
6. **Size.** The bundle budget rises from 8.75 kB to 9.25 kB (8.99 kB after these changes).

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| `Date` as `toISOString()` (chosen) | The OpenAPI `date-time` format is RFC 3339; servers parse it; same text in every time zone | A server that wants `format: date` (`2026-11-08`) needs a `querySerializer` or a string |
| `Date` as `String(date)` (before) | No change | Local time, time zone name in the user's language; not a date-time any server reads |
| `Date` as epoch milliseconds | Short | Not what `format: date-time` describes |
| Leave out empty parts (chosen) | `a=1&b=2`; no empty parameter names on the wire | A server that read `&&` as an empty parameter (none can) sees a change |
| Send `name=` for an empty array | Says "empty" on the wire | No OpenAPI style defines it; openapi-fetch also leaves the top-level empty array out |
| JSON unless `parseAs`, with a hint in the error (chosen) | Same results as openapi-fetch; the error says how to read a text body | A `text/plain: string` operation still needs `parseAs: "text"`, as upstream |
| Read `text/*` bodies as text when `parseAs` is not set | Runtime matches the generated `string` type of `text/*` media | Rejected: every `new Response(JSON.stringify(x))` double and every server that sends JSON as `text/plain` would silently get a string instead of an object, breaking the drop-in promise |
| `SyntaxError` with status, type, hint and excerpt (chosen) | Existing `catch (e instanceof SyntaxError)` keeps working; the message says what came back and what to do | The message carries 100 characters of the body, which may reach logs |
| A new exported error class with `response` | Typed access to the response | New public API and bytes for one case; the client has no error classes to fit into |
| Remove `TRACE()` | No platform surprise | Breaking change; `trace` operations exist in OpenAPI |

## Consequences

- Each code change is a user-visible fix with its own changeset.
- The migration guide lists the changes under client fixes, and the API page documents the rules
  and the `TRACE` table.
- The serializers touched here were split into helpers of at most 30 lines, so
  `serializeObjectParam` and `serializeArrayParam` lose their ADR-036 suppressions.
- The excerpt in the parse error is at most 100 characters of a body the server sent; it holds no
  request data.
- Only the bodies that threw before are affected: a body that parsed as JSON gives the same data.

## Amendment (2026-11-08): findings of the rc.3 bug hunt

The bug hunt on rc.3 (`RC4_BUGS.md`, items S2 and F2) found two gaps in this decision.

### The parse error holds no body text (S2)

Decision 4 put the first 100 characters of the body into `error.message`. An OAuth token endpoint
that answers in form encoding unless it is asked for JSON (GitHub does this) sends
`access_token=gho_…`, so the token went into `String(error)`, `console.error` output, log lines and
the `value` of an error tracker event. The Context said that the excerpt "holds no request data";
it holds response data, which is just as secret.

1. The message is ``Response <status> (<Content-Type or "no Content-Type">) is not JSON (<length>
   characters); <hint>``: the length of the body text, never the text. The hint and the
   `SyntaxError` class stay.
2. The parser's error stays the `cause`. Its message is the platform's: V8 quotes up to 10
   characters of the input (`Unexpected token 'a', "access_tok"... is not valid JSON`), and
   openapi-fetch 0.17 threw that error as it is, so nothing new reaches a log through it.
3. To see the body, read the response with `parseAs: "text"`; the docs say so.

| Option | Pros | Cons |
| --- | --- | --- |
| Status, type, length and hint (chosen) | Tells an HTML page (a long body of a `text/html` type) from a short message; no secret can leak | The text itself takes one more request with `parseAs: "text"` |
| Keep a shorter excerpt (20 characters) | Shows the start of a page | A token or a session id fits in 20 characters |
| Keep the excerpt, mask values that look secret | Readable | Guessing what a secret looks like misses some; extra code |
| A `body` property on the error | Text available to code | Error trackers serialize own properties too |

### Dates in form bodies (F2)

Decision 1 covered parameters only. In an `application/x-www-form-urlencoded` or
`multipart/form-data` body a `Date` is an object, so it hit the nested value check of ADR-013
(decisions 7 and 10) and threw `Nested form values need your own bodySerializer()`.
openapi-fetch 0.17 sent `String(date)` in a form, a local-time text.

4. A `Date` field, or a `Date` item of an array field, is sent as `toISOString()` in both form
   bodies, by the same rule as parameters: a value with a `toISOString` method counts.

### Size

5. The fixes of the rc.3 bug hunt (S2, S3 and F1 to F6, in this ADR and in the amendments of
   ADR-013, ADR-025 and ADR-030 of the same date) take the bundle from 8.99 kB to 9.37 kB
   minified (3.57 kB to 3.70 kB gzipped), over the 9.25 kB budget. The largest parts are the
   `baseUrl`-aware path check (F1), the stream body with its `duplex` (F5), the FormData header
   rule (F3) and the fuller `Response` check (F6). The code was already cut down: object keys
   reuse the value encoder, and the form bodies share one `Date` rule with parameters. The rest is
   the behavior, so the budget rises to 9.5 kB. Correctness ranks above size (CODING_PRINCIPLES
   §1), and the descriptions state the new gzipped size.

## Amendment (2026-11-09): the parse error has no `cause`

Point 2 of the amendment above is wrong. It said the parser's error quotes "up to 10 characters"
and that nothing new reaches a log through it. A recheck found that V8 quotes a short input whole
(`Unexpected token 's', "sk_live_abc123" is not valid JSON`) and the first 10 characters of a
longer one, and JavaScriptCore (Bun, Safari) quotes the first token it fails on
(`Unexpected identifier "gho_16C7e4..."`), which for a bare token body is the token itself. Error
trackers and `console.error` print the `cause` chain, so the secret reached a log through it. That
openapi-fetch 0.17 threw the same error does not make it safe: the point of the message rule is
that the client's error holds no body text.

Point 2 now reads:

2. The client's `SyntaxError` has no `cause`. The parser's error adds only body text and a position
   that differs by engine; the status, the `Content-Type`, the length and the hint say what came
   back, and `parseAs: "text"` shows the body when the caller chooses to read it.

| Option | Pros | Cons |
| --- | --- | --- |
| No `cause` (chosen) | No body text anywhere in the error; fewer bytes | The engine's position is gone; the body takes a `parseAs: "text"` request |
| A sanitized cause (name and position only) | Keeps a position | The position must be parsed out of engine-specific messages; a made-up error is no better than none |
| Keep the parser's error | Platform detail kept | Leaks short secrets whole on V8 and the first token on JavaScriptCore |

## Review trigger

A report of a server that needs empty parameters on the wire or a `Date` in another format, a
2.0 decision to follow the response `Content-Type`, or a Bun release that returns the body of a
`TRACE` response.

## Amendment (2026-11-09): what openapi-fetch 0.17 sent for a `Date`

A recheck with openapi-fetch 0.17.0 and the default query serializer corrected the Context table:
`query: { list: [date] }` and `query: { o: { at: date } }` throw "Deeply-nested arrays/objects
aren't supported", because the default styles explode arrays and objects. `String(date)` was sent
only with `explode: false` (`form`, `spaceDelimited`, `pipeDelimited`) and in an
`application/x-www-form-urlencoded` body. A `Date` on its own in the query or the path was left
out, as the table says. The decisions do not change; the changelog lists the wire changes
(urlencoded and `explode: false` values, and values that were left out) as changes that can need
work.

## Amendment (2026-11-09): the path check names the template, not the URL

The path check of ADR-013 and ADR-030 threw `Dot path segment in <url>` and
`Empty first path segment in <url>`. The URL holds the `baseUrl`, which may carry credentials
(`https://user:secret@host`), and the values, which may carry a token (`/files/{token}`); errors
reach logs and error trackers, as the parse error does (amendment "the parse error has no
`cause`"). The messages now name the part of the template from the segment of the first parameter
on, before `?` or `#` (`Dot path segment in "{name}/raw"`): it says which
parameters to look at and holds no value and no part of the `baseUrl`. Masking secrets in the URL
was rejected for the reason the parse error does not mask its excerpt: a guess at what a secret
looks like misses some.

## Amendment (2026-11-09): the path check names one template segment

The amendment above named the template from the segment of the first `{…}` on. The client
serializes the `baseUrl` and the path as one template, so a `{` in the `baseUrl` (a server
variable left in it, `https://user:secret@{region}.api.example/v1`) moved that start into the
`baseUrl`, and the message showed its credentials. The message now names only the template segment
that made the bad segment (`Dot path segment in "{id}"`, `Empty first path segment in "{org}"`).
Values are percent-encoded and add no `/`, so segment `i` of the URL comes from segment `i` of the
template, and a segment that serializes to `.`, `..` or nothing holds only parameters and dots.

The size budget rises from 9.6 kB to 9.7 kB: the segment check takes the minified bundle from
9,597 to 9,640 bytes, 40 bytes over the old budget. Correctness ranks above size
(CODING_PRINCIPLES §1), as in the amendments of ADR-013.

## Amendment (2026-11-09): header parameter values

The runtime hunt before rc.5 found that `params.header` values went to `Headers` as they were: a
`Date` as local time (`Thu Jan 01 1970 01:00:00 GMT+0100`), an object as `[object Object]`, an
array as `a, b` from `Headers.append`. The value rules of this ADR now cover headers too, in the
`simple` style, the only style OpenAPI defines for headers:

1. A `Date` is `toISOString()`, as in the query and the path.
2. An array is `a,b` and an object is `name,value` pairs (`role,admin`): the value is written by
   `serializeArrayParam` and `serializeObjectParam` in the non-exploded `simple` style, the
   default for headers, so a header follows the rules of a `simple` path parameter (decision 2).
   An empty array or object sends no header.
3. `null` still removes a header set at a lower level, and other values are sent as their text.
4. Values are not percent-encoded (`allowReserved`): a header holds no URL, and `Headers` rejects
   what it cannot send. The `headers` option keeps its own rules (an array is appended item by
   item).

| Option | Pros | Cons |
| --- | --- | --- |
| `simple` style, not exploded (chosen) | OpenAPI's default for headers; same `Date` text as the query | An exploded object header (`role=admin`) needs a string |
| Read `explode` from the schema | Exact | The client has no schema at runtime |
| Keep `Headers.append` for arrays | No change for arrays | `a, b` is not the `simple` style; objects still `[object Object]` |

## Amendment (2026-11-09): size after the rc.5 client fixes

The fixes of the runtime hunt before rc.5 take the bundle from 9,640 to 10,524 bytes (size-limit,
minified): telling bodies by their type tag and copying a FormData into the `FormData` option
(ADR-030), status keys by first digit (types only, ADR-025), the empty body by `parseAs`, header
parameters in the `simple` style (above), the query before a fragment, and an `Error` of another
realm in `onError`. The budget rises from 9.7 kB to 10.6 kB. Correctness ranks above size
(CODING_PRINCIPLES §1), as in the amendments of ADR-013. The size the docs state comes from the
same measure: about 10.5 kB minified and 4 kB gzipped; `openapi-typesafe-react-query` is about
2.2 kB minified and 1 kB gzipped, so its "1 kB" is now "2 kB minified, 1 kB gzipped".

## Amendment (2026-11-10): nested values, object names and partial query options

The recheck of the rc.5 fixes found three more cases.

1. A nested object or array as an array item or an object value, in a header or in a query or
   path parameter that is not exploded, was sent as `[object Object]`. Every value now goes
   through one function that fails for it, with the message of a nested query value.
2. The names of a non-exploded object were percent-encoded also with `allowReserved`, so a header
   object `{ "a b": "c" }` went out as `a%20b,c`, while the docs say header values are not
   encoded. A name is part of the value, so `allowReserved` keeps it as it is too.
3. A request's `querySerializer.array` or `.object` replaced the client's whole, so
   `{ array: { explode: false } }` dropped the client's `pipeDelimited` style. Since each of
   `style` and `explode` may be left out, they merge by key: the request's, then the client's,
   then the default.

With the platform body classes of ADR-030 the bundle grows from 10,524 to 10,742 bytes
(size-limit, minified; about 4.2 kB gzipped). The budget rises from 10.6 kB to 10.8 kB, and the
docs state about 10.7 kB minified and 4 kB gzipped. Correctness ranks above size
(CODING_PRINCIPLES §1), as in the amendments above.

## Amendment (2026-11-11): the nested value error names the hook, and `undefined` options

The recheck of the rc.6 fixes found two more cases.

1. A nested object or array in a path parameter failed with the query message, which tells the
   user to write a `querySerializer()`; the path's hook is `pathSerializer()`. Each location now
   has its own message on the shared start `NESTED_VALUE_ERROR`: the query names
   `querySerializer()`, the path `pathSerializer()`, and a header names no hook, since headers
   have none. The path and headers check an array or object for nested members before they
   serialize it, so the check inside the shared serializers stays the query's.
2. A request's query option set to `undefined` (`{ array: { explode: opts.explode } }` from a
   wrapper) replaced the client's value, since a spread copies `undefined`. An option that is
   `undefined` now counts as left out, at the top level (`allowReserved`) and in `array` and
   `object`, as the docs say.

| Option | Pros | Cons |
| --- | --- | --- |
| Check the members before the path and header serializers (chosen) | One message per location; the public serializers keep their contract | A second walk over the members of an array or object |
| Pass the message into `encodeValue` and the serializers | One walk | A new parameter through public functions that users call |
| Catch and rethrow the query error in the path serializer | No new check | Matches on a message text to tell errors apart |

The two checks and messages take the bundle from about 10.95 kB to 11.22 kB (size-limit,
minified). The budget rises from 11 kB to 11.3 kB; the docs keep "about 11 kB minified". The
smaller choices are listed above and are worse. Correctness ranks above size
(CODING_PRINCIPLES §1), as in the amendments above.

## Amendment (2026-11-12): the serializers name the hook by style, and option types take `undefined`

1. The exported `serializeArrayParam` and `serializeObjectParam` still failed with the query
   message for a path style, also when a user's `pathSerializer()` calls them. They now check
   their members themselves, by the `style` they get: `simple`, `label` and `matrix` name
   `pathSerializer()`, the other styles `querySerializer()`. The path styles are the keys of one
   map, `PATH_STYLE_JOINERS`, which also joins their exploded parts. The default path serializer
   no longer checks first; headers still do, since a header has no hook to name. The public
   signatures are unchanged.
2. The types of `QuerySerializerOptions` say `| undefined` on every option, so the `undefined`
   rule above also compiles under `exactOptionalPropertyTypes`.

The bundle stays within the 11.3 kB budget (11.27 kB).

## Amendment (2026-11-12): every client and request option takes `undefined`

The amendment above typed the members of `QuerySerializerOptions` with `| undefined`, but not the
`querySerializer` option itself, nor the other options, so a wrapper that passed its own optional
`querySerializer` or `baseUrl` on still failed under `exactOptionalPropertyTypes` (TS2769,
TS2379). The rule is now general: every optional option of `ClientOptions`,
`CustomFetchClientOptions` and `RequestOptions` that the client counts as left out when it is
`undefined` says `| undefined` in its type: `baseUrl`, `fetch`, `Request`, `FormData`,
`querySerializer`, `bodySerializer`, `pathSerializer`, `headers`, `requestInitExt`, `parseAs`,
`middleware` and `params`. The runtime already took `undefined` for each one (defaults and
truthiness checks); a test sends a request with all of them `undefined`. The options from the DOM
lib's `RequestInit` keep its types, which are not ours to change, and an optional `body` already
included `undefined`. Types only; the bundle is unchanged.

## Amendment (2026-11-12): an error body is parsed by its `Content-Type`

`readErrorBody` ran `JSON.parse` on every error body, as openapi-fetch does, and kept the text
only when that failed. The types (ADR-025, amendment of 2026-11-12) and the docs say that an error
body of a media type that is not JSON is the text, a `string`. So a `text/plain` body `429`,
`true`, `0` or `null` came back as a number, a boolean or `null`, and with `0` or `null`
`if (error)` was skipped and a failure looked like an empty success. The client now reads the
`Content-Type` of an error response:

1. A JSON media type (`JSON_MEDIA_TYPE_RE`: `json` or a `+json` suffix, with parameters): the
   body is parsed; a body that does not parse stays the text, as before.
2. Any other media type: the text, unparsed.
3. No `Content-Type`: nothing names the media type, so the body is parsed when it is JSON, else
   it is the text. The types cannot see a missing header; they describe the media type that the
   document declares, which a server that follows it sends. The docs say so.

A success body is unchanged: `parseAs` decides, whatever the `Content-Type` (openapi-fetch parity).

| Option | Pros | Cons |
| --- | --- | --- |
| By `Content-Type`, try JSON without one (chosen) | Runtime, types and docs agree; a server that sends JSON without a header still works | Differs from openapi-fetch for non-JSON error bodies that parse |
| Type every non-JSON error body as `unknown` | No runtime change | Loses the `string` for HTML and text errors; `if (error)` still skipped for `0` and `null` |
| Text whenever the header is not JSON, also when it is missing | Simplest rule | A JSON error without a `Content-Type` becomes a string, which its type does not say |

The `"Content-Type"` name is now one constant, which keeps the bundle within the 11.3 kB budget
(11.296 kB).

## Amendment (2026-11-13): the error type follows the media type too

The amendment above changed the runtime only. The error types still gave the declared schema of
every media type that `Media` picks, so with the default `Media` a `text/plain` error with an
`integer` or `boolean` schema was typed `number` or `boolean`, while the client returns the text:
`error === false` compiled and was never true. The rule is now the runtime's, for each declared
error media type (`ErrorBody` in `helpers.ts`):

1. A JSON media type (the pattern of `JSON_MEDIA_TYPE_RE`, in any case): the schema.
2. A media range (`*/*`, `application/*`, `text/*`, any `<type>/*`, with or without
   parameters), or a content map with an index signature (`Record<string, …>`): the schema or a
   `string`. The client parses any `<type>/json`, `text/json` too, so every range may hold JSON.
3. Any other media type: a `string`, whatever its schema.

One type-level JSON rule serves the JSON helpers and the error types (`JSONMediaPattern`,
`JSONMediaRange`, `IsJSONMediaType`). `JSONMediaRange` was `*/*` and `application/*` only; it
is now every range, so `SuccessResponseJSON`, `ErrorResponseJSON` and `JSONLike` also take a
`text/*` body, like an `application/*` one. Success `data` is unchanged otherwise: the default
`parseAs: "json"` parses any body, so a picked media type keeps its schema.

Success and error bodies now have an alias each. A branch on the body class inside one alias, or
error bodies mapped first and then indexed by `Media`, made the result of a wrapper generic in the
path unrelated to a `FetchResponse` with another `Media` (TS2322, ADR-030). The error type picks
media types by key instead (`Content[keyof Content & Media & JSONErrorMediaTypes<Content>]`, plus
`string` when a picked media type may be text), which relates as before.

`ParseAsResponse` also follows the runtime for a `parseAs` that may be `undefined`: each member of
the union gives its body and `undefined` is `"json"`, so `parseAs: "text" | undefined` (a wrapper
that passes its option on, allowed since `undefined` options are typed) gives `string | T`. An
optional `parseAs` (the declared init type) still gives `T`, as in openapi-fetch. The type reads
`Options["parseAs"]` rather than `infer`: TypeScript relates a value to a deferred conditional type
through both branches only when it infers nothing, and the react-query hooks return a call's data
as this type for a generic path.

| Option | Pros | Cons |
| --- | --- | --- |
| Error type by media type (chosen) | Types and runtime agree | A schema of a non-JSON error is not used |
| Parse non-JSON error bodies again | Schemas stay meaningful | Brings back the falsy `0` and `null` errors |
| Type every non-JSON error body as `unknown` | No wrong type | Loses the `string` that HTML and text errors are |

Types only; the bundle is unchanged.

## Amendment (2026-11-13): `parseAs` values, media type parameters and undeclared error bodies

The type hunt on rc.10 found three more gaps between the types and the runtime.

1. **An optional narrow `parseAs`.** `ParseAsResponse` gave `T` for any optional `parseAs`, so a
   wrapper's `options: { parseAs?: "text" }` typed `data` as the JSON body while the client
   returned a string. The rule is now the values the property may have: each one gives its body,
   and `undefined` or a left-out `parseAs` is `"json"`. Only options whose `parseAs` may be every
   value and may be left out (the declared `parseAs?: ParseAs | undefined`, also as a required
   `ParseAs | undefined`), or that have no `parseAs`, give `T`, as in openapi-fetch. A required
   `parseAs: ParseAs` gives every body. Under `exactOptionalPropertyTypes` an optional property
   counts as possibly left out too. Each check takes the options as its checked type and a fixed
   type (`RequiredParseAs`, `WithoutParseAs<Value>`), checked once per value, not one union of
   them: TypeScript splits `parseAs?: ParseAs` into its values against a union and matches each
   one, and a variable extends type would no longer relate the data of a generic call to a
   wrapper's (ADR-030).
2. **Media type parameters.** `JSONMediaPattern` let its `${string}` run across `;`, so
   `text/plain; profile=urn:a+json` and `message/http; msgtype=application/json` were typed as
   JSON while `JSON_MEDIA_TYPE_RE` reads them as text. Whether a media type is JSON, or a media
   range, is now read from its subtype: the text after the first `/` and before the first `;`,
   without trailing spaces and tabs, with a type before the `/`, as the regular expression wants.
   `JSONLike`, `RequestBodyJSON` and the error types follow it. A template cannot keep a
   `${string}` out of the parameters, so the JSON helpers (`SuccessResponseJSON`,
   `ErrorResponseJSON`) pick by key: the media types of the operation's responses that this rule
   reads as JSON or as a media range (`JSONMediaKeys`). Only the wide key of a content map with an
   index signature is picked by the pattern, as it names no media type.
3. **Error responses without `content`.** A response declared as `404: { description }` types
   `error` as `undefined`, while a body the server sends anyway reaches `error` as the text or the
   parsed JSON. The types keep `undefined`: as point 3 of "an error body is parsed by its
   `Content-Type`" says, they describe what the document declares, which a server that follows
   it sends, and a response without `content`
   declares no body. `unknown` would be true for every server, but it absorbs the declared error
   bodies of the other statuses: `error` of an operation with a `400` schema and a bare `404`
   would lose the schema, and code written against openapi-fetch that reads it would no longer
   compile. The docs say how to type such a body (declare its `content`) and to check
   `response.ok`.

| Option | Pros | Cons |
| --- | --- | --- |
| `parseAs` values, fixed check types (chosen) | Runtime and types agree for optional and union options | One check per value instead of one check |
| Read `Options["parseAs"]` after one `extends { parseAs?: … }` | Short | A variable extends type broke the generic wrapper relations; `{}` and `{ headers }` need special cases |
| Subtype read by inference (chosen) | Exactly the regular expression | Only for classifying; the helpers then pick the keys it classifies |
| Bare error response stays `undefined` (chosen) | Follows the document; declared schemas kept | A body the document leaves out is not typed |
| Bare error response as `unknown` | True for any server | Absorbs every other error schema of the operation |

Types only; the bundle is unchanged.

## Amendment (2026-11-14): generic options and unions of operations

1. **Options of a generic call.** The amendment above made `ParseAsResponse` one conditional type
   on the values that `parseAs` cannot have (`[MissingParseAsValues<Options>] extends [never]`).
   It no longer distributed over `Options`, so for the options of a generic call (a wrapper
   generic in the path that passes `{ ...init, parseAs: "text" }`, or takes
   `FetchOptions<…> & { parseAs: "text" }`) TypeScript read it through both of its branches, and
   `data` was the text and every JSON body of the paths (TS2322 where rc.10 and openapi-fetch give
   `string`). `ParseAsResponse` distributes over `Options` again, as openapi-fetch's does:
   TypeScript reads a deferred distributive conditional type through the constraint of its
   check type, where `parseAs` is known. The check on the missing values moved into the index
   (`BodyType<T>[ParseAsKey<Options>]`): as a branch, TypeScript read it through both branches
   too while reading that constraint, since `[never]` fits any check type there. Each member of a
   union of options now gives its own data, as in openapi-fetch and rc.10:
   `{ parseAs: ParseAs } | undefined` gives every body, not `T`. The rules for one set of options
   are unchanged.
2. **JSON helpers of a union of operations.** `JSONMediaKeys` indexed its mapped type by
   `keyof T`, which for a union of response maps is only the status codes they share, so the media
   types of the other statuses were lost, and `ErrorResponseJSON<OpA | OpB>` gained a `string`.
   `SuccessResponseJSON` and `ErrorResponseJSON` now distribute over the operations: each one
   picks the JSON media types of its own responses, and the keys of one cannot pick a media type
   of another.
3. **A user `Media` filter is a key template.** `` createClient<paths, `${string}/json`>() ``
   picks keys by the template, as point 1 of ADR-025's amendment "a response body is typed as the
   client returns it" says, and a template's `${string}` runs across parameters. So it picks
   `message/http; msgtype=application/json`, whose body the client returns as text, and not
   `application/problem+json; charset=utf-8`: an error response with both is typed `string`,
   while a problem+json body arrives parsed. This is the accepted limit of a key filter (ADR-025);
   matching `Media` by JSON form was rejected there, as it breaks generic wrappers with another
   `Media`. The docs say to use the default `Media`, an exact media type, or the JSON helpers.

| Option | Pros | Cons |
| --- | --- | --- |
| Distribute `ParseAsResponse`, check in the index (chosen) | Generic wrappers get the `parseAs` body, as in rc.10 and openapi-fetch | A union of options is read member by member |
| Keep one check over the whole union | `{ parseAs: ParseAs } \| undefined` gives `T` | Generic options give every body |
| Distribute the JSON helpers over operations (chosen) | Each operation picks its own media types | None found |
| Distribute only `JSONMediaKeys` | Smaller change | The media types of one operation pick in another |

Types only; the bundle is unchanged.

## Amendment (2026-11-15): generic options and generic operations stay sound

The type hunt on rc.12 found that code generic in its options or in its operation could assign
`data` and `error` to unrelated types.

1. **Rule: a type parameter is read as every value it may stand for.** TypeScript relates a
   deferred conditional type to another type through the constraint of its check type, so a
   response type is sound for generic code only when its result for the constraint covers every
   subtype of it. This holds for the options, the operation and the paths alike; a type that
   gives an exact answer for a concrete argument must not give a narrower one for a constraint.
2. **Generic options.** The distributive `ParseAsResponse` of the amendment above read an init
   generic in its type (`Init extends FetchOptions<…>`) through its constraint, the declared
   options, whose `parseAs?: ParseAs` gives the JSON body as in openapi-fetch. A caller may pass
   `{ parseAs: "text" }` as that `Init`, so a wrapper assigned a string to a JSON type. The
   declared options of a generic path (`init: FetchOptions<…<Path>>`) gave the JSON body for the
   same reason; TypeScript reads both the same way, so they cannot differ. `ParseAsResponse` now
   checks first whether the options always have a `parseAs`. TypeScript reads the true branch of
   a distributive conditional type for a constraint too when a subtype of the constraint fits the
   extends type, so options that are a type parameter give every body their `parseAs` may pick,
   as in openapi-fetch and rc.11. The extends type infers the options
   (`RequiredParseAs & infer _Options`): `RequiredParseAs` alone fits no subtype of an init with
   required parameters, and a type parameter there breaks the relation of a wrapper's declared
   response to the client's (ADR-030), which needs the same extends type on both sides. Concrete
   options and options whose `parseAs` is known keep the results of the amendment above.
3. **Generic operations.** `ResponseObjectMap` checked `T extends { responses: any }`, so the map
   of an operation generic in its type (`Op extends Record<string | number, any>`) was read through
   the constraint as `any`, and `SuccessResponse`, `ErrorResponse`, `SuccessResponseJSON` and
   `ErrorResponseJSON` of it fit any type, in rc.11 too. The check names the `Record` constraint
   instead, and a type without `responses` gives `never` (`unknown` does not meet the constraint
   of the response types).
4. **Generic paths.** `FilterKeys` of a path of `Paths extends {}` has no constraint, so
   TypeScript found none for the operation of a call in code generic in `Paths` and related its
   response types to any type: a library that takes any `Client<Paths>` could assign `data` to a
   `number`, and an annotated result became `undefined` for its callers. `PathOperation` takes
   `NonNullable` of the operations before `Extract`, which changes no operation and gives the
   checked type a constraint.

| Option | Pros | Cons |
| --- | --- | --- |
| Check required `parseAs` first, inferred extends type (chosen) | Generic inits give every body; known `parseAs` stays exact; wrapper relations kept | A generic declared init no longer gives the JSON body (rc.12 did) |
| Keep `Options extends unknown` | Generic declared init gives the JSON body | A generic init that a caller sets to `"text"` is typed JSON |
| Extends type `Options & RequiredParseAs` | Same results for calls | Wrappers that return the client's response as their own (TS2322) |
| Non-distributive `ResponseObjectMap` | Sound for generic paths of generic `Paths` | Generic paths of concrete `Paths` lose their bodies |

Types only; the bundle is unchanged.

## Amendment (2026-11-15): response types of open constraints

The type hunt on rc.13 found that point 3 above left holes: a constraint that leaves the responses
open still gave response types that fit any type. With `Ps extends Record<string, any>` (as
swr-openapi's users write) or `Record<string, Record<HttpMethod, {}>>` (openapi-react-query), the
`error` of a generic call fit a `number`; so did the response types of `Op extends
{ responses: any }` and of `Op extends OperationObject`. A `parseAs` typed `any` gave `never` data,
and `responses: Map | undefined` (or `responses?: Map`) lost its bodies (rc.12 kept them).

1. **The rule.** A response type gives `any` for a concrete `any`, the declared bodies for a
   concrete operation, and a type no narrower than `unknown` for a constraint that leaves the
   responses open. Each response type reads its map in two steps:
   1. `IsAny<Map> extends true ? any`. The check type is not a type parameter, so for a generic
      map TypeScript reads only the other branch: it leaves an `any` branch out of the constraint.
   2. The bodies (`SuccessMapBodies`, `ErrorMapBodies`, internal), which read an `any` map as
      `unknown`. Step 1 caught every concrete `any` map, so only a read through a constraint still
      has one.
   `SuccessResponse`, `ErrorResponse`, `SuccessResponseJSON`, `ErrorResponseJSON` and the `data`
   and `error` of `FetchResponse` all follow it.
2. **`ResponseObjectMap`** is `T extends { responses?: unknown } ? Extract<T["responses"],
   Record<string | number, any>> : never`. `Extract` drops `undefined` from an optional or
   `| undefined` map, so those keep their bodies; `any` stays `any` (read by step 1); a type
   without `responses` still gives `never`.
3. **`FetchResponse` no longer has openapi-fetch's shape.** `data` and `error` were
   `Readable<SuccessResponse<ResponseObjectMap<T>, Media>>` and its `ErrorResponse` twin. With that
   shape the `error` of a generic path of `Record<string, Record<HttpMethod, {}>>` paths still fit
   a `number`, so they are now internal types that apply the rule to the operation and add a
   deferred `T extends never ? unknown` check. No operation fits it and `never` gives `never` in
   both branches, but while `T` is generic TypeScript reads it as the union of its branches, and
   its `unknown` ends the comparison: without it, `Readable` and `ParseAsResponse` around the bodies
   took that comparison past ten levels, which TypeScript takes as related. A probe operation that
   only open constraints fit gave the same results and was dropped as needless. Concrete operations
   give the same types as in rc.13, checked on the big examples (GitHub, Stripe, DigitalOcean).
   Generic code that builds or reads a `FetchResponse` through `Readable<ErrorResponse<…>>` no
   longer type-checks (TS2322): it should name `FetchResponse<…>["error"]`.
4. **`parseAs` typed `any`** gives `any` data, as in openapi-fetch: `ParseAsValues` checks
   `IsAny` of the options and of their `parseAs` (also an optional one) before its other branches;
   it gave `never` data.

Known limits: a constraint that names statuses with `any` bodies
(`Op extends { responses: { 200: any } }`) gives those bodies as declared (`any`), and a chain of
type parameters (`Q1 extends Q0`, `Q0 extends PathsWithMethod<Ps, "get">`) of generic `Paths` is
deep enough that TypeScript relates the operation itself to anything, in rc.13 too.

| Option | Pros | Cons |
| --- | --- | --- |
| Two steps: `any` first, then bodies with `any` as `unknown` (chosen) | Concrete `any` stays `any`; open constraints give `unknown`; concrete results unchanged | `FetchResponse` is no longer textually openapi-fetch's |
| Keep openapi-fetch's `FetchResponse` shape | Generic code may use `ErrorResponse` for `error` | The openapi-react-query constraint keeps the hole |
| `unknown` for every `any` map | Simplest | `createClient<any>()` loses `any` data (rc.13 and openapi-fetch give `any`) |
| Probe operation `{ responses: { [unique symbol]: true } }` | Same results | More types for no gain |

Types only; the bundle is unchanged.

## Amendment (2026-11-16): response maps with an index signature over statuses

A hand-written response map with only an index signature over statuses
(`responses: Record<string, X>`, `{ [status: number]: X }`, `` { [status: `2${string}`]: X } ``)
gave `never` for both `data` and `error`: a status was matched by its whole text against the
success or error pattern, and `string`, `number` or `` `2${string}` `` is in neither. Such a map
says that any status it covers may answer with `X`, so a wide key now matches a pattern when one
status of the pattern is among the keys it covers, and `X` types both `data` and `error`. The check
runs only for wide keys (a record of the key that `{}` meets); a literal key names one status and
is matched as before, so generated maps keep their types: the printed `data`, `error` and JSON
helper types of every operation of the GitHub, Stripe and DigitalOcean examples are identical to
rc.14, and the type-check of a Stripe bench gains about 1% instantiations.

An index signature whose bodies are `any` (`Record<string, any>`,
`Record<string, { content: any }>`) is read by the two-step rule above, as an `any` map:
`IsAnyResponseMap` replaces `IsAny` of the map in both steps, so a concrete one gives `any` and one
read through a constraint gives `unknown`. Reading it as bodies gave `any` through a constraint
too, which fits every type; rc.14 gave `unknown` there, and still does. For a union of maps, one
open member gives `any`, as an `any` member does. Maps that name their statuses are not affected,
also with `any` bodies (the known limit above stays). The legacy `FirstErrorStatus` helper checks
named statuses one by one and keeps its rc.14 result (`never` for such a map).

| Option | Pros | Cons |
| --- | --- | --- |
| A wide key matches the statuses it covers; `any` bodies read as an `any` map (chosen) | Index signatures type both classes; open constraints stay `unknown`; generated output unchanged | Two more internal types |
| Match wide keys only | Simplest | `Record<string, any>` through a constraint fits every type (regression against rc.14) |
| Keep `never` | No change | A hand-written `Record<string, X>` map types neither `data` nor `error` |

## Amendment (2026-11-16): headers are read once per request

A request with a body merged its headers twice (once for the body serializer, once for the
request), and a client merged its own headers at each request. A one-shot iterable given as
`headers` (`map.entries()`, a generator) is its own iterator, so the first read used it up: a POST
with a body sent no `authorization`, and client headers went only with the first request. Such an
iterable is now read into pairs once (at `createClient` for the client's headers, at the start of
each request for the request's), and both merges read the pairs. Merging once and reusing the
result was rejected: the merged `Headers` has no `null` left, so a `Content-Type: null` that
removes a header would no longer remove the JSON `Content-Type` that the second merge adds first.
Records and `Headers` objects are still read at each request, so later changes to them count.

The bundle grows to 11.43 kB minified; the budget rises from 11.3 kB to 11.45 kB, and the docs
keep "about 11 kB minified".

## Amendment (2026-11-17): one rule for every header form; optional statuses

1. **Pairs follow the rule of the other forms.** `mergeHeaders` read a list of pairs through
   `new Headers`, which sends the text of every value: `null` was sent as `"null"`, `undefined`
   as `"undefined"` and `["1", "2"]` as `1,2`, while the same pairs as a `Map` or a record removed
   the header, sent nothing or appended `1, 2`. Since the one-shot iterables of the amendment
   above are read into pairs, `map.entries()` and the `Map` it came from sent different headers.
   Every form is now read by one rule: `null` removes a header, `undefined` sends nothing, an
   array appends its items, any other value sets the header. A list of pairs still joins a name
   it repeats, in any letter case, as `Headers` joined it, and a pair that is no list of two still
   throws a `TypeError`.
2. **Iterators read at the call.** A request's pairs are read into a list of `[name, value]` lists
   when the request is called, so an iterator as one of the pairs (`[[name, value].values()]`) is
   read once too: the second merge of a request with a body threw for it. A client's pairs are
   read once when the client is made only when the list or one of its pairs is an iterator; an
   array is still read at each request, so later changes to it count.
3. **Types.** `HeadersOptions` takes any `Iterable<readonly [string, HeaderValue]>` (a `Map`,
   `map.entries()`, a generator), with the values a record takes: the runtime accepted them and
   the docs named them, but the types rejected them (TS2322). Headers of such a type type a body
   serializer's result as `string | FormData`, as for `Headers` and arrays.
4. **Optional statuses.** `SuccessBodies` and `ErrorBodies` read `T[K]["content"]`, which is
   `unknown` for a status that the map marks optional (`200?: X`, `Partial<Record<200, X>>`) or
   types `X | undefined`. Such a status is still a declared status, so its body is read from
   `NonNullable<T[K]>`, and `data` and `error` are typed by it, as for a required status. Generic
   and index-signature maps keep their types.

Behaviour that changes against rc.15: pairs with a `null`, `undefined` or array value (also from
an iterator or a generator) remove, skip or append as a record does; a request with an iterator as
a pair sends it; optional statuses type `data` and `error`. Records, `Map` and `Headers` objects
send what they sent.

| Option | Pros | Cons |
| --- | --- | --- |
| One rule for all forms, repeated pair names joined (chosen) | `map.entries()` sends what its `Map` sends; pairs mean what records mean | Pairs with `null` no longer send the text `"null"` |
| Keep `Headers` for pairs | Upstream's behaviour | An iterator and its `Map` send different headers |
| Read an iterator into a record | No pair branch | Loses a repeated name, which `Headers` joins |

The bundle grows from 11.43 kB to 11.88 kB minified (4.49 kB gzipped): the pair reader and the
one merge rule. The budget rises to 11.9 kB, and the docs say "about 12 kB minified (4.5 kB
gzipped)". Correctness ranks above size (ADR-013, ADR-030).

## Amendment (2026-11-23): a level's value replaces the lower one in every form

1. **An array replaces too.** The client merges headers in levels: its own, the request's, then
   the request's `params.header`. For each name, the first value that a level gives now removes
   what the lower levels gave it; inside one level, an array appends its
   items and a name the pairs repeat appends, as before; `null` removes; `undefined` skips. A
   request's `Accept: ["text/csv"]` was appended to the client's `Accept`, and sent
   `application/json, text/csv`, while a string replaced it and the docs say the request wins.
   rc.15 replaced for pairs (read through `new Headers`) and appended for records and `Map`s
   (upstream's behaviour); rc.16 appended for every form. A value that sends nothing gives no
   value: `undefined` and an empty array, an empty list as RFC 6570 reads it, keep the lower
   level's value, in every form and in `params.header` (where an object of no member, or one whose
   `simple` text is empty, such as `[""]`, sends nothing too). Only `null` removes. A list that may
   be empty (`Accept: selected`) must not wipe a client's default, and openapi-fetch and rc.16 also
   kept it.
2. **Headers are read by what they are.** Every iterable object is read by its pairs, any other
   object as a record. An object with a `get` method was read as `Headers` (`entries()`), which
   the types do not say: a `URLSearchParams` that repeats a name kept only its last value, an
   iterable class without `entries()` threw, and a `Map` given to `defaultBodySerializer` had its
   `Content-Type` read by `map.get("Content-Type")`, which matches no lower case name. A `Headers`
   of any realm iterates its pairs, so it sends what it sent; `defaultBodySerializer` reads its
   headers by the same rule (a `Headers` of another realm, upstream #2637, is iterable too). The
   check by `get` stays only where the client tells a `Request` or a `Response` of another realm.
3. **Helper types of optional statuses.** `SuccessResponseJSON` and `ErrorResponseJSON` picked
   their media types from `T[Status]`, which is `X | undefined` for an optional status, so such a
   status gave no media type and its error kept the `string` of its text media types.
   `OKStatusUnion` kept the `undefined`, and `FirstErrorStatus` skipped an optional status, since
   `{ 404?: X }` does not extend `{ 404: unknown }`. Each now reads the status as declared, without
   its `undefined`; `FirstErrorStatus` walks its statuses in the same order, an index signature
   still names none, and an `any` map still gives `any`. The `any` test returns `any`, not `T`:
   on a type parameter, `IsAny<T>` stays unresolved and its `T` branch was the type parameter
   itself, which hid the Response Object of the constraint from generic code
   (`FirstErrorStatus<T>["content"]` failed with TS2339; the rc.16 chain resolved it).
   `OKStatusUnion` now distributes over `T` for the same reason: `OKStatusUnion<T>["content"]`
   failed on a type parameter (in rc.16 too), and a union of maps gives each map's success
   responses instead of `never`, as `FirstErrorStatus` does. A type test checks every rewritten
   helper on a type parameter.

Behaviour that changes against rc.16: a request (or client) array for a name replaces the lower
level's value instead of being appended to it (an empty array still keeps it); a `URLSearchParams`
or a `Map` that gives a name twice (in two letter cases for a `Map`) sends both values; an iterable
with a `get` method is read by its pairs, a non-iterable one as a record; `Headers` that hold two
`set-cookie` values merge both. Against rc.15 also: pairs and iterators with an array value replace
as before, records and `Map`s with an array value no longer append, and pairs with an empty array
(`[["x", []]]`), which rc.15 sent as an empty `x:` header in place of the client's, now keep the
client's value.

| Option | Pros | Cons |
| --- | --- | --- |
| The first value of a level replaces, in every form (chosen) | Matches the docs; one rule for every form and value | Differs from openapi-fetch, which appended an array to the client's value |
| Keep appending arrays | openapi-fetch's behaviour | A request cannot replace a client header with a list; the docs and the forms disagree |
| Tell `Headers` by `get` | Upstream's check | Reads other objects with `get` wrong; the types do not say it |

The fetch bundle grows from 11.87 kB to 11.93 kB minified, past its 11.9 kB budget, which rises
to 12 kB: the `get` branch and the old merge branches went, and the check of a value that sends
nothing came. Correctness ranks above size (ADR-013, ADR-030).
