---
title: Threat model
description: How openapi-typesafe treats untrusted OpenAPI documents, what it defends against, and the open risks
---

# Threat model

Reviewed on 2026-11-02 against the code at the commit that adds this file,
and again on 2026-11-06 after the security audit before 1.0.0 (ADR-033; ADR-030, amendment).
Review it again when a new input, option or output is added, and before each major release.

## What we protect

| Asset | Why it matters |
| :-- | :-- |
| The developer's machine and CI runner | The generator runs there with the user's rights, often on documents from other people |
| The generated `.ts` file | It is committed and compiled into applications; code in it runs everywhere they run |
| Requests made by the fetch client | They carry credentials and user data to the API |
| The published npm packages | Every user installs them; a compromised release reaches all of them |

## Trust boundaries

| Input | Trusted? | Notes |
| :-- | :-- | :-- |
| The OpenAPI document and every document it references | **No** | Often downloaded from a vendor or a URL; treat it like data from the network |
| CLI flags, `redocly.yaml`, Node API options | Yes | Chosen by the developer |
| `transform`, `postTransform` and other callbacks, `inject` text | Yes | The developer's own code; it may write any TypeScript on purpose |
| Values passed to the fetch client at run time (path, query, body, headers) | **No** | Often come from end users |
| Dependencies and the release pipeline | Verified | Lockfile, pinned actions, provenance |

## Threats and controls

Status: **Controlled** (a control and a test exist), **Accepted** (documented, no change), or
**Open** (a follow-up is needed; listed at the end).

### T1. Code injection into the generated file — Controlled

A name, description, enum value, path or other text from the document ends the comment, string,
template literal or key it is written into, and the rest becomes code in the generated file.

- Controls: descriptions and other comment text escape `*/`; string literals and quoted keys use
  full escaping (`application/print/literal-text.ts`); line comments of `--enum` turn line breaks
  into spaces; raw type text built from document text is escaped
  (`domain/ir/raw-text-escapes.ts`); identifiers are built only from characters that TypeScript
  accepts in a name, and an empty enum name fails with `ENUM_NAME_EMPTY`.
- Two inherited injections were found and fixed in this review
  (docs/internal/research/legacy-bugs.md #12 and #13): `--root-types` with a quote in a component name, and `--path-params-as-types` with a
  backslash or `${` in a URL.
- Tests: `test/security/injection.test.ts` puts generated attack payloads into every text field
  under every option that changes how text is written, and checks that the output parses and that
  the payload never becomes an identifier. `test/domain/ir/raw-text-escapes.test.ts` checks that
  escaped text reads back unchanged.

### T2. Denial of service by a crafted document — Controlled

Deep nesting, long `$ref` chains, cycles, unsupported keys, YAML aliases that expand a file a
billion times, a `$ref` in an extension or an example that contains itself, or a server that never
answers (or sends its body one byte at a time) crash or hang the generator.

- Controls: typed errors `SCHEMA_TOO_DEEP`, `SCHEMA_REF_INVALID`, `SCHEMA_KEY_UNSUPPORTED`; a
  60-second limit on every remote fetch, body included; the YAML parser stops at 100 levels; a
  YAML file whose aliases expand it more than 100 times past 1,000,000 nodes fails with
  `SCHEMA_PARSE_FAILED`; at most 10,000 remote documents per schema (one API of a `redocly.yaml`, whose APIs are
  generated one after another), fetched at most 16 at a time,
  so a document that keeps referring to new URLs ends with `SCHEMA_REF_FORBIDDEN` instead of
  sending requests until the local ports run out (ADR-033); remote bodies are read as a stream
  and counted after `gzip`, `deflate` or `br` is decoded, so a body larger than 128 MiB, or remote
  documents larger than 256 MiB together for one schema, end with `SCHEMA_REF_FORBIDDEN` (reasons
  `remote-document-too-large`, `remote-documents-too-large`) before a compressed "zip bomb" fills
  the memory, also through a `customFetch` of the Redocly config; the parser counts the nodes it
  builds, and remote documents of one schema that parse into more than 8,000,000 nodes together stop
  with `SCHEMA_REF_FORBIDDEN` (reason `remote-documents-too-many-nodes`), since a dense body takes
  far more memory than its bytes; path keys are scanned in linear time. In a value without a type
  (an `x-` key, an example, a `default`) the schema loader puts the target of a `$ref` in its
  place, so a small document can hold one object at a billion places, or an object that contains
  itself. Every walk over the loaded document reads such an object once, unless it holds a
  discriminator or an `allOf`; a cycle, and values that repeat at more than 1,000,000 places and
  more than 100 times what the document stores, end with `SCHEMA_TOO_DEEP`. A union nested in
  others does not keep the names of all levels above it, and a part of an `allOf` is read against
  the parts that share a keyword with it, not against all of them.
- Residual risk: the limits bound the memory of remote documents, they do not make it small.
  Documents just under them peak at about 1.2 to 2.3 GB of resident memory with the default heap
  of 4 GB, and finish within a heap of 2 GB (measured; the largest real document, Microsoft Graph
  beta, takes about 1.6 GB). Run untrusted documents in a process whose memory limit you choose.
  Local files have no size limit. With `--enum`, an `allOf` whose parts give one place thousands of
  different enums compares each with the others: 3,000 of them (190 kB) take about 4 seconds, and
  twice as many about four times as long. A discriminator that repeats up to the limit above takes
  about 2 seconds and 1.4 GB before the error.
- Tests: `test/defensive/`, and `test/growth/`, which counts the work for documents that grow.
  Limits are listed in docs/advanced.md, "Limits".

### T3. Local file read through `$ref` — Controlled by an option (R1)

A local document can refer to any file the process can read (`$ref: ../../home/me/.kube/config`).
A YAML or JSON file is parsed, and its content can land in the generated file, for example as an
`example` in a comment. A document loaded from a URL could do this too until 1.0: Redocly resolves
its `$ref`s with `new URL()`, so `C:/Users/me/x.json` (a drive letter, an absolute path on
Windows) and `file:///…` became local paths that were read from disk.

- Control, always on: a `$ref` in a remote document that does not resolve to an `http(s)` URL is
  refused with `SCHEMA_REF_FORBIDDEN` (reason `local-ref-from-remote`, ADR-033).
- Control: `--local-ref-root <dir>` (`localRefRoot`) refuses a local `$ref` outside the directory,
  after links are resolved, with `SCHEMA_REF_FORBIDDEN` (ADR-017). It is off by default, because
  the behavior is inherited and documents rely on references outside their directory.
- Tests: `test/security/ref-access.test.ts`.

### T4. Requests to internal hosts (SSRF) through remote `$ref` — Controlled by an option (R2)

Any document can make the generator fetch any `http(s)` URL it can reach, including
`localhost`, private networks and cloud metadata addresses, and put the response into the output.
This matters in CI and on servers that generate types from user-supplied documents.

- Control: `--remote-ref-hosts <hosts>` (`remoteRefHosts`) refuses a remote `$ref`, and each
  redirect, to a host that is not listed, with `SCHEMA_REF_FORBIDDEN`; `[]` refuses all
  (ADR-017). The root document, which the developer chose, and its redirects are not limited. It is off by default, as in openapi-typescript. A listed name is trusted: its address
  is not checked after DNS resolution.
- Tests: `test/security/ref-access.test.ts`, `test/adapters/redocly-loader/ref-access.test.ts`.

### T4a. Configured credentials sent to another host — Controlled

`resolve.http.headers` in `redocly.yaml` often carries an API key. A document, or a server it
names, tries to get it sent somewhere else: through a redirect to another origin (fetch keeps every
header but `Authorization`, `Cookie` and `Proxy-Authorization`), through a URL whose query makes a
`*` pattern match (`https://evil.example?.trusted.example/x.yaml`), or over plain HTTP.

- Controls: the loader chooses the headers itself for every request and every redirect hop, from
  the protocol, host and path of the parsed URL; a header goes over HTTPS or to a loopback host,
  and over plain HTTP to another host only when its pattern starts with `http://`; redirects are always followed by hand (ADR-033).
- Tests: `test/security/configured-headers.test.ts`,
  `test/adapters/redocly-loader/ref-access.test.ts`.

### T4b. Credentials in messages and logs — Controlled

A URL with user info (`https://user:token@host/spec.yaml`) as the input, in a `$ref` or in a
redirect fails, because fetch refuses such URLs, and the message named the whole URL. In CI the
token ended up in the job log.

- Controls: every typed error message, the URLs in `details`, the `cause` chain of a typed error
  and every line the terminal logger writes show such a URL as `https://***@host/…`, and the query
  of every URL as `?***`, since it often holds an API key or a signature (`?api_key=…`); a
  location that does not parse as a URL is shown with everything up to its last `@` hidden; a
  URL is found by the rule the loader reads every location with, so a URL written without `//`
  (`http:host/api.yaml?key=…`, `http:\\host\…`) is hidden too, and a `://` in a query does not
  start a URL there (ADR-033, amendment of 2026-11-17); and a
  `$ref` with an uppercase scheme loads as a URL instead of a file path that showed it (ADR-033).
  A component the bundle names after a URL with a query is named without it, so the query never
  reaches the generated file; the redaction of a `cause` walks its nested objects too; and the
  CLI's line for a written file hides the secrets of its source URL. A document's name and every
  location the user wrote (the schema argument, an output, a flag, an API's `root`) is one URL
  as written, which may hold a space or a quote (`http://host/my api.yaml?key=…`); free text ends
  a URL at a space, so each place that puts such a name into a message hides its secrets as one
  URL where the message is made: parser and fetch errors, refusals, lint problems, malformed
  `$ref`s, unsupported keys and every CLI line. In free text a URL runs to a space, a double
  quote or an angle bracket (a single quote stays in it, as the URL standard keeps it in the user
  info and the path: `https://user:pa'ss@host/…`), and every URL start is read, also one that a
  list or other text joins to the URL before it (`['http://h/a','http://user:token@h2/b']`). The
  user info is what the URL standard reads where the authority parses, so a path with an `@` and
  a drive path show as they are; where it does not parse, the user info runs to the last `@`
  before the query. The query runs to the fragment or the end of the run, so whatever a list
  joins after a query without a space is hidden with it (ADR-033, amendment of 2026-11-23). A
  backstop pass that does not read URLs then hides any user info and any query after a URL mark
  that the scan left shown; it is checked to find nothing in what the scan alone hides, and a
  property test checks that text without a secret shows as it is. A detail that is one location
  (`ref`, `source`) is hidden by the one-location rule and then by the walk. A YAML parser's code
  excerpt, which cuts long lines and may drop a URL's scheme, is hidden by position. Every other
  text in `details` hides URL secrets by the same walk as the `cause`. Header values from
  `redocly.yaml` are never printed.
- Tests: `test/domain/url-secrets.test.ts`, `test/domain/free-text-urls.test.ts`,
  `test/domain/free-text-urls.property.test.ts`,
  `test/domain/free-text-urls-unchanged.property.test.ts`,
  `test/domain/url-secret-backstop.test.ts`, `test/api/location-details-secrets.test.ts`,
  `test/domain/code-excerpt-secrets.test.ts`, `test/domain/cause-secrets.test.ts`,
  `test/defensive/remote-refs.test.ts`, `test/defensive/remote-name-secrets.test.ts`,
  `test/cli/location-secrets.test.ts`, `test/cli/no-slash-url-secrets.test.ts`,
  `test/cli/location-url.test.ts`,
  `test/adapters/redocly-loader/query-named-components.test.ts`, `test/cli/run-cli.test.ts`,
  `test/adapters/terminal-logger/terminal-logger.test.ts`.

### T4c. Forged CI commands and hidden lines in the output — Controlled

A path key, an `operationId` or a file name of a project holds a line break or an escape
sequence. Printed as it is, the line break starts a line that CI reads as a command (`::error …`
in GitHub Actions, `##vso[…]` in Azure Pipelines), and the escape sequence erases the lines
before it or moves the cursor.

- Controls: the terminal logger of the generator and the report of the migration command show
  every control character as an escape (`\n`, `\u001b`), so each message stays one line
  (ADR-045). The generated file escapes text on its own (T1).
- Tests: `test/domain/terminal-text.test.ts` in both packages,
  `test/adapters/terminal-logger/terminal-logger.test.ts`, the migration's
  `test/application/report.test.ts`.

### T5. Unsafe requests from the fetch client — Controlled

User-supplied path parameters move the request to another path (`..`) or, with an empty first
value and a relative `baseUrl`, to another host (`//evil.example`), query and header values
break the request, or keys of an object parameter (data from `additionalProperties`) add a
parameter, a path segment or an object member.

- Controls: path values are always percent-encoded, and query values unless the parameter sets
  `allowReserved`; a path value that would form a `.` or `..` segment makes the call throw
  (`Dot path segment in "…"`, ADR-013), because percent-encoding keeps dots; a path that starts with
  `//` once the values are in (an empty first value) throws too, because a browser reads it as
  another host (ADR-030, amendment); values go into the template as text, never as replacement
  patterns; query parameter names are percent-encoded too, except `[ ] $ : @ ,`, and object keys
  without exceptions (ADR-013, decision 9 and its amendment); a server that decodes a query before
  it splits it (`qs`) can still read `,` `[` `]` in a key as structure, inside that one parameter,
  so the docs say to validate keys from end users; headers go through the platform `Headers` class,
  which rejects line breaks.
- Tests: the fetch client's serializer tests, `test/common/path-dot-segments.test.ts` and
  `test/common/param-name-encoding.test.ts`.
- Known, by the Fetch standard: on a redirect to another origin, `fetch` drops only
  `Authorization`, `Cookie` and `Proxy-Authorization`. A credential in a custom header
  (`X-API-Key`, an `apiKey` security scheme) is sent to the new origin, by this client as by
  openapi-fetch and any `fetch` caller. The client keeps the platform's default
  (`redirect: "follow"`), because changing it would break APIs that redirect within their own
  host. The docs give the controls: send credentials in `Authorization`, set `redirect: "error"`,
  or add the key in a middleware for the API origin only, with `redirect: "manual"`
  ([Redirects and custom auth headers](/fetch/middleware-auth#redirects-and-custom-auth-headers)).

### T6. Supply chain — Controlled

A compromised dependency, GitHub Action or npm token publishes a malicious version.

- Controls: lockfile with exact versions; GitHub Actions pinned by commit SHA; few runtime
  dependencies (ADR-005 for the schema loader); `attw` and packed-tarball checks; trusted
  publishing with provenance and no npm tokens; SBOM; dependency review and update bots;
  Scorecard; branch rulesets.
- Known: `@redocly/openapi-core` 1.x pulls in dependencies with published advisories
  (docs/internal/research/backlog.md, item 2); ADR-005 keeps 1.x for 1.0, and its review trigger covers this.
  The latest review (GHSA-g3hv-75wg-m249, minimatch) is in ADR-005, "Reviews".
- Known, development only: the docs site's `vitepress` 1.6.4 (latest stable) pins `vite` 5, which
  has GHSA-587h-7wmj-h5pm (the dev server's open-in-editor check, Windows only). It does not reach
  any published package; it is fixed when vitepress 2 is stable.

### Prototype keys — Tested

`__proto__`, `constructor` and `prototype` as schema, property, path, parameter, operation and enum
names are kept and generate valid TypeScript, and the fetch client serializes them as names without
writing to `Object.prototype` (`test/security/prototype-keys.test.ts`,
`packages/openapi-typesafe-fetch/test/common/prototype-keys.test.ts`). Inside
an `x-` extension, an example or a keyword OpenAPI does not define, the schema loader (Redocly 1.x)
cannot read some of these keys (`valueOf`, or a `constructor` whose value has a `name`); those fail
with the typed error `SCHEMA_KEY_UNSUPPORTED`, which names each key (docs/advanced.md, "Limits"). A document passed to the Node
API as a JavaScript object literal loses a `__proto__: …` key before the generator sees it, because
the literal sets the prototype; use a computed key (`["__proto__"]: …`) or pass JSON or YAML text.

### T7. Trusted inputs used as an attack path — Accepted

`redocly.yaml` plugins, callbacks and `inject` run or emit any code by design. A project that lets
others change them has a code-review problem, not a generator problem.

## Advice for users

- Treat an OpenAPI document from someone else like code: review changes to it, and review the
  diff of the generated file before you commit it.
- When the document is not yours, set `--local-ref-root` and `--remote-ref-hosts` (see
  [Untrusted documents](/advanced#untrusted-documents)), and generate in a sandbox or CI job with
  no secrets and no access to internal networks (T3, T4).

## Open risks

None. R1 and R2 are controlled by opt-in options (ADR-017). Whether they become the default is
decided in the 2.0 planning, as ADR-017 (decision 5) records.
