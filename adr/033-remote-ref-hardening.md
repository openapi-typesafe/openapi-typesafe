# ADR-033: Remote `$ref` loading is hardened by default

- Status: Accepted
- Date: 2026-11-06

## Context

The security audit before 1.0.0 (B2) found gaps in how the generator loads remote documents.
ADR-017 made the `$ref` limits opt-in, because the limits change which documents load. The gaps
below are different: closing them does not refuse any document a real project relies on, so they
are closed by default. Each one is inherited from openapi-typescript 7.13 and Redocly 1.34.

**Configured headers leak (F1, F11).** Redocly sends the `resolve.http.headers` of `redocly.yaml`
(often an API key) to every URL whose raw text matches a minimatch pattern, and lets fetch follow
redirects.

- Fetch drops only `Authorization`, `Cookie` and `Proxy-Authorization` on a redirect to another
  origin. An `X-Api-Key` went on to the new origin. With `--remote-ref-hosts` the loader already
  followed redirects itself (ADR-017), without it fetch did.
- A `*` matches `?` and `#`, so `*.trusted.example/**` matched
  `https://evil.example?.trusted.example/x.yaml`, a URL of `evil.example`.
- A pattern without a protocol matched `http://` too, so the header could go over plain HTTP.

**A remote document reads local files (F2).** Redocly resolves a `$ref` of a remote document with
`new URL(ref, base)`. `C:/Users/me/x.json` gives `c:/Users/me/x.json`, a URL with the scheme `c:`,
and `file:///etc/x.json` stays a `file:` URL. Redocly fetches only `http(s)` URLs and reads every
other `$ref` from disk: on Windows the first one is an absolute path. The threat model (T3) said a
remote document cannot do this.

**Remote fan-out has no bound (F4).** Nothing limits the number of remote documents or of parallel
fetches. A server that returns documents with 150 `$ref`s each to new URLs, three levels deep, made
one run send 16,212 requests and fail with "fetch failed" when the local ports ran out. With new
URLs at every level it never ends; the `$ref` depth limit does not apply, because each chain is
short.

## Decision

1. **Headers are chosen per request from the parsed URL.** The loader takes the configured headers
   out of the config it gives Redocly and adds them itself, in its fetch, for each request and for
   each redirect hop. A pattern is matched against `protocol//host/path` of the parsed URL: no user
   info, query or fragment. Redocly's own matcher does the matching (`readFileFromUrl` with a fetch
   that only records the headers), so a pattern and an `envVariable` mean what they mean in Redocly.
2. **HTTPS or loopback, unless the pattern says `http://`.** A pattern without a protocol, or with
   `https://`, applies to `https:` URLs and to `http:` URLs of this machine (`localhost`,
   `127.0.0.0/8`, `[::1]`): loopback traffic does not cross the network, and a local dev server
   with a pattern like `localhost:8080/**` keeps working. A pattern that starts with `http://` is
   an explicit choice for an internal server and applies to `http:` URLs of any host.
3. **Redirects are always followed by the loader**, with or without a host list, at most 20 (the
   Fetch standard's limit, which applied without a host list before; ADR-017 had 5 with one). A
   hop gets only the headers its own URL matches.
4. **A remote document refers only to URLs.** A `$ref` whose base is an `http(s)` document and that
   does not resolve to an `http(s)` URL is refused before it is read, with `SCHEMA_REF_FORBIDDEN`
   and the reason `local-ref-from-remote`, with or without `--local-ref-root`.
5. **A default bound on remote documents, no option.** One run loads at most 10,000 remote
   documents (the root included; a document is counted once, as Redocly caches it). The next one
   is refused before it is fetched, with `SCHEMA_REF_FORBIDDEN` and the reason
   `too-many-remote-documents`. At most 16 remote documents are fetched at the same time; a
   document's redirects share its slot. Local files are not counted: the file system bounds them.
   - ADR-017 made its limits opt-in because real documents rely on what they refuse. No real
     document relies on more than 10,000 remote files: the largest split documents we know have a
     few thousand files, and a run that fetches 10,000 over the network takes minutes. So the bound
     is a default, in the spirit of ADR-021: no working setup breaks.
   - No option to change it, until a report shows a document that needs more (YAGNI). The values
     are injected into the loader (`DEFAULT_REMOTE_DOCUMENT_LIMITS`), so tests use small ones.

## Alternatives

| Option | Pros | Cons |
| --- | --- | --- |
| Choose headers per hop from the parsed URL (chosen) | One rule for the first request and every redirect; a pattern keeps Redocly's meaning | The loader re-implements the header step of Redocly's fetch |
| Drop all configured headers on any origin change | Simple | A redirect between two hosts that one pattern names (`*.example.com`) loses its credentials |
| Own glob matcher or a direct `minimatch` dependency | No call into Redocly's fetch helper | A second matcher whose edge cases differ from Redocly's; a new runtime dependency (ADR-005) |
| Keep sending headers over HTTP for patterns without a protocol | No change for a dev server whose pattern has no protocol | Credentials in clear text whenever a document or a redirect says `http://` |
| Refuse only drive letters | Closes the Windows case | `file:` and other schemes still become cwd-relative paths; no real remote document refers to the reader's disk |
| Opt-in document limit next to `--remote-ref-hosts` | No default changes | The default run still ends only when the ports run out, or never; T2 claims a default control |
| A lower default bound (1,000) | Fewer requests before the error | Close to the size of real split documents fetched from GitHub |
| Only a concurrency limit | Never refuses a document | An endless fan-out then runs forever instead of failing |
| Opt-in, as in ADR-017 | No change at all | The safe behavior needs a flag no one knows about; the leak is not a feature anyone relies on |

## Consequences

- A `redocly.yaml` whose pattern has no protocol and that loads from a plain HTTP server no longer
  sends that header there. The fix is to write the pattern with `http://`. The changeset and
  docs/cli.md ("Auth") say so.
- A remote document with a `$ref` to a local file no longer loads. No remote document can rely on
  that: the file is on the reader's machine, not the server's.
- A remote multi-file document is fetched 16 files at a time instead of all at once; on a slow
  link this can take longer than before, and it no longer exhausts local ports.
- A redirect chain of 6 to 20 hops now loads with `--remote-ref-hosts`.
- docs/security/threat-model.md lists the headers as T4a and corrects T3.

## Review trigger

The schema loader changes (ADR-005, Redocly 2.x), or Redocly changes `readFileFromUrl`; a report
of a real document with more than 10,000 remote files, or one that loads slower with 16 parallel
fetches.

## Amendment (2026-11-08): the decoded size of remote documents is bounded

The review before rc.4 (RC4 S4) found no bound on the size of a remote document. Fetch decodes
`gzip`, `deflate` and `br` before the loader sees the body, and the loader read the body whole:
four documents of 0.4 MB on the wire became 1.6 GB in memory, and larger ones ended the process
with an out-of-memory crash. The threat model called T2 controlled.

6. **Remote bodies are read as a stream, and the decoded bytes are counted while they arrive.**
   Past 256 MiB for one document, or 512 MiB for all remote documents of one load together, the
   read stops, the rest of the body is cancelled, and the load fails with `SCHEMA_REF_FORBIDDEN`
   and the reason `remote-document-too-large` (`details.maxDocumentBytes`) or
   `remote-documents-too-large` (`details.maxTotalBytes`). A `customFetch` of the Redocly config
   is wrapped the same way, as it is for redirects. Local files are not limited: they are read as
   they are on disk, with no decoding step that multiplies them.
   - 256 MiB per document: the largest document of the 1,820-entry compatibility corpus is
     Microsoft Graph beta, 71 MiB, so the limit is more than three times it. It is half of the
     longest string V8 holds (about 512 MiB): a body that passes can still become the text the
     parser needs; a larger one could not be parsed anyway.
   - 512 MiB per load: twice the document limit, so a split document may be twice the largest
     single one. It bounds what a crafted set of documents can make the process hold to that much
     text and its parsed form; the gzip proof now stops at about 590 MB of resident memory.
   - The two values join `RemoteDocumentLimits` (`DEFAULT_REMOTE_DOCUMENT_LIMITS`), which the
     composition roots inject, so tests use small ones. As in decision 5 there is no user option
     until a report shows a document that needs more.

| Option | Pros | Cons |
| --- | --- | --- |
| Stream and count decoded bytes, per document and per load (chosen) | Stops a zip bomb before the memory is taken; the total also stops many documents just under the document limit | Two more limits to document |
| Check `Content-Length` | No stream code | It is the compressed size, and a server may leave it out |
| Refuse `Content-Encoding` | Closes the decompression case | Real servers compress large documents; an uncompressed huge body is still unbounded |
| Only a per-document limit | One value | 10,000 documents of 256 MiB each are still allowed (decision 5) |
| A user option for the limits | A project with a larger document can raise them | No such document is known (YAGNI); one more flag in every composition root |

Review trigger: a report of a real document larger than 256 MiB, or of a run whose remote
documents together are larger than 512 MiB.

## Amendment (2026-11-09): limits bound the memory, not only the bytes

The round-2 hunt (S4) found that decision 6 bounded bytes, not memory. A remote body of 250 MiB
of `[{},{},…]`, under both byte limits and under a quarter of a megabyte as gzip, ended the
process with "JavaScript heap out of memory" at its 4 GB heap: parsing turns three bytes into an
object. The docs and threat model T2 claimed more than held. Measured on Node.js 26 and macOS
(peak resident memory of one `openapiTS()` call, one remote document behind a `$ref`):

| Remote body | Peak memory |
| --- | --- |
| Microsoft Graph beta (71 MiB, 2.65 million parsed nodes), gzip | 1,553 MB |
| `[{},…]`: 16 / 32 / 64 MiB (5.6 / 11 / 22 million objects) | 850 / 1,461 / 2,563 MB |
| `[0,…]`: 16 / 32 / 64 MiB (8 / 16 / 32 million numbers) | 686 / 1,327 / 1,954 MB |
| One string of 127 / 255 MiB; two of 255 MiB | 1,173 / 1,931 / 2,485 MB |

So text costs about 7 bytes of memory per byte (copies on the way from the stream to the parsed
string), and a parsed node about 110 bytes; the 1,820 corpus documents have at most 0.1 nodes
per byte, a crafted body 0.33 or more. Decision 6 now reads:

6. **Remote documents are bounded in bytes and in parsed nodes.** The body is read as a stream
   and its decoded bytes are counted as before, with lower limits: **128 MiB per document**
   (1.8 times Graph beta) and **256 MiB per load** (a split document may be twice the largest
   single one). The resolver parses every remote document itself, with Redocly's own
   `parseYaml` and its rule for which documents are parsed, and the parser reports every node
   it builds (keys included): past **8,000,000 nodes for all remote documents of one load**
   (three times Graph beta) the parse stops, before the rest is built, and the load fails with
   `SCHEMA_REF_FORBIDDEN`, reason `remote-documents-too-many-nodes` (`details.maxNodes`). The
   three values are in `DEFAULT_REMOTE_DOCUMENT_LIMITS`; tests inject small ones. Local files
   stay unlimited.

With these limits the crafted bodies above stop at 278 MB (250 MiB of `{},`, by bytes),
1,403 MB (127 MiB of `{},`, by nodes) and 1,491 MB (127 MiB of `0,`), and the largest ones that
pass peak at 1,560 MB (two strings of 127 MiB) and 1,687 MB (7.3 million objects): about what
Graph beta takes. The docs ("Limits") and T2 state these numbers and no more: the limits bound
the memory of remote documents near that of the largest real one; they do not make it small.

The node count also showed that counting the stored nodes of a parsed document (the YAML alias
check) spread an array of millions of children into one call, which overflowed the stack; it now
pushes them one by one.

| Option | Pros | Cons |
| --- | --- | --- |
| Lower byte limits only | One mechanism | A dense body costs 40 times its bytes: a limit low enough for it (about 40 MiB) refuses Graph beta |
| Count structure characters in the stream before parsing | Stops before parsing | YAML has no cheap exact count; an estimate counts commas and colons in descriptions and overstates real documents 2 to 4 times |
| A node limit per document as well as per load | Names the document | Every document is under the load limit too; one more value for no case |
| Count nodes while parsing, lower byte limits (chosen) | Exact for JSON and YAML; bounds both costs that were measured | The resolver parses remote documents itself, with Redocly's rule copied (ADR-005 pins Redocly 1.34) |

Review trigger: a real remote document larger than 128 MiB or with more than 8 million nodes, a
Redocly upgrade (the parse rule is copied), or a measured peak above 2 GB within the limits.

## Amendment (2026-11-09): the review at the 2 GB trigger

The recheck of the round-2 hunt hit the trigger above. A remote schema of 7.8 million nodes that
the output uses (39 objects of 100,000 properties each, 54 MiB of JSON) peaked at 2,121 MB through
the Node API and 2,320 MB through the CLI. It also showed that the limits counted per load while
the docs and T2 said "per run": the CLI generated the APIs of a `redocly.yaml` all at once, as
openapi-typescript does, so two such APIs passed 10 million remote nodes in one run (2.4 GB), and
the CPU work of a large API delayed the fetch of a small one until its 60-second limit ended it.

Our own measurements of the same schema, on Node.js 26 and macOS, varied from 1,657 to 2,283 MB
between runs with the default heap of 4 GB. With `--max-old-space-size=2048` (about the default
heap on a machine with 8 GB of memory) the CLI generated two of these APIs and peaked at
1,975 MB. So a peak above 2 GB is the garbage collector using the room it has, not memory the
schema needs: the limits still end a remote document that would crash the process. Decisions:

7. **The limits count per schema, and a run generates one schema at a time.** The CLI generates
   the APIs of a config one after another, in the order of the config, and writes them at the
   end as before (ADR-043). A run takes the memory of its largest API, plus the text of the
   others until they are written, and no API holds up the fetches of another. The docs and T2
   say "per schema".
8. **The printed text is one flat string.** The text writer joined its parts with `+=`, and V8
   keeps such a string as a tree of its parts until it is flattened: about six times the size of
   the text. The CLI keeps each API's text until every API is generated, so the first of two
   large APIs kept about 760 MB (six times its 127 million characters). The writer now collects
   the parts and joins them once; with the two APIs above the run peaked at 2,172 MB, against
   2,048 to 2,192 MB for one of them alone.
9. **A request whose connection closed before any response is sent once more.** Generating one
   API after another showed the next cost of CPU work: the server closed a kept-alive connection
   while the process was busy, and the next request on it failed with `EPIPE`. RFC 9112 §9.3.1
   allows a client to send an idempotent request again in that case, and browsers do. The
   loader's own fetch sends a `GET` or `HEAD` once more, within the same 60-second signal, when
   fetch fails with `ECONNRESET`, `EPIPE` or `UND_ERR_SOCKET` before a response; a second failure
   is thrown. A `customFetch` of the Redocly config is not retried: it owns its connections.

The byte and node limits stay: lowering them would buy back memory that a 2 GB heap does not
need, and refuse documents three times smaller than now.

| Option | Pros | Cons |
| --- | --- | --- |
| One budget of remote bytes and nodes for all APIs of a run | The docs' "per run" becomes true | A config with several real APIs, each well under the limits, fails because of the others |
| Generate the APIs one after another (chosen) | Memory of the largest API; no timeouts from another API's work | A config of many remote APIs takes the sum of their times, not the longest |
| Lower the node limit to 6 million | Peaks under 1.8 GB | Refuses a document 2.3 times Graph beta for memory a 2 GB heap has |
| Keep each API's text as UTF-8 bytes until written | Smallest possible held text | Decodes again to write and to check; fixes only the CLI, not `astToString` |
| Retry every failed fetch with backoff | Covers more network errors | A refused connection or a DNS failure is an answer; retrying it only waits |

Review trigger: a remote document within the limits that fails with "heap out of memory" in a
heap of 2 GB, or a report of a config of many remote APIs that became too slow.

## Amendment (2026-11-09): messages hide the query of a URL

Messages hid the user info of a URL (`https://***@host/…`) and showed the rest. A schema URL
often carries its secret in the query instead: an API key (`?api_key=…`) or the signature of a
pre-signed URL (`?X-Amz-Signature=…`). Every failure to load such a URL printed it, in CI job logs
too.

Decision: messages, the URLs in `details`, and the terminal logger hide the whole query of every
URL as `?***`; the path and the fragment stay, so a message still names the document and the
place in it. `src/domain/url-secrets.ts` finds a URL by its `://` and takes it whole, up to a space,
quote or angle bracket, which a serialized URL percent-encodes; the scan stays linear. Hiding only
parameters with secret-looking names was rejected: no list of names covers every API.

## Amendment (2026-11-09): the cause chain, unparsable URLs and the case of a scheme

The recheck of the amendment above found three ways a URL secret still left the generator.

1. **The `cause` of a typed error kept the original error.** `console.error(error)`,
   `util.inspect` and error trackers print the whole chain, and a lower-level error quotes the URL
   (fetch refuses `https://user:token@host/…` and names it). `OpenAPITypesafeError` now keeps a
   copy of its cause, of the same class and with the same fields, whose text has the secrets
   hidden; an error with nothing to hide stays the same object, so `error.cause.code` works as
   before. Dropping the cause was rejected: the CLI and users read the network reason from it.
2. **A location that does not parse as a URL crashed the CLI** (`Unexpected error: TypeError:
   Invalid URL`, exit code 70), and the Node API threw the parser's `TypeError`. The CLI now fails
   with `CLI_LOCATION_INVALID` (exit code 2) and the Node API with `SCHEMA_SOURCE_INVALID` (reason
   `url`). Their messages hide everything from the `://` to the last `@` before the query: without
   a parse there is no telling where the authority ends (`http://user:a/b@host/x`).
3. **A `$ref` with an uppercase scheme** (`HTTP://host/x.yaml`) was read as a file path, because
   Redocly takes only `http://` and `https://` as URLs; the path no longer looked like a URL, so its
   "not found" message showed the user info and the query. A scheme is the same in any case (RFC
   3986, section 3.1), so the resolver writes it in lowercase and the `$ref` loads as the URL it
   is, within the same limits. The Node API reads a source string with such a scheme as a URL too.

A URL in a message now also ends before punctuation that the message puts after it (`…?***: 404`,
`(…?***)`), which the hidden query took with it.

## Amendment (2026-11-10): component names, nested causes, the success line and root redirects

The audit of rc.4 found three more ways a URL secret left the generator, and two remote
documents that failed to load.

1. **Component names.** Redocly bundles a `$ref` to a whole remote document, or two targets with
   the same pointer, into a component named after the last segment of the URL. The query stayed
   in that name: `https://host/schemas/pet?token=…` became `components["schemas"]["pet?token=…"]`
   in the generated file, and in every message that named it. The loader now renames such a
   component after the URL without its query and fragment (`pet`, or `pet-2` when that name is
   taken; a URL with no last segment is named after its host), and rewrites every `$ref` and
   `mapping` value that names it. The bundle's own problems are shown by the new names. The name
   is known only after the bundle, so the rename is a step after it, like the `$ref` repair;
   changing the URL Redocly keeps for each document was rejected: Redocly also uses it to tell
   documents apart, and two URLs that differ only in the query are two documents.
2. **Nested objects of a cause.** Redocly's parse error keeps the URL in `originalError.mark.name`
   and in `source.absoluteRef`; the redaction walked only the error properties of a chain. It now
   walks every own property of every object and array of the cause, up to eight levels deep, and
   drops what is deeper, so no secret is kept unread. Binary data is kept as it is.
3. **The success line** of the CLI (`🚀 <source> → <output>`) printed the source URL as written.
   It now hides its secrets like every other line.
4. **The extension of a remote document** was read from the whole URL, query included, so
   `pet.yaml?token=…` served as `text/plain` was kept as text and failed as a schema, as did a
   document at a path with no extension (`/schemas/pet`), which APIs often use. The extension is
   now read from the path of the URL, and a remote document whose path has no extension is
   parsed as YAML or JSON. A local file without an extension is still kept as text, as Redocly
   keeps it, since a Markdown `description` may be such a file.
5. **Redirects of the root document** were checked against `--remote-ref-hosts`, although the
   root is never limited (ADR-017, decision 2): a spec URL that redirects to a CDN failed with
   `SCHEMA_REF_FORBIDDEN`. The fetch now knows the root's URL and checks only the redirects of the
   other documents.

## Amendment (2026-11-10): the document of a renamed component, and redirected bases

1. **The document of a renamed component.** The rename found a component's document by its name:
   the text behind the last `/` of the URL. A query with a `/` (`pet.json?ref=feature/new-api`,
   GitHub's contents API) gives every document of that branch the name `new-api`, so the map of
   names kept one document, and the pet schema became `owner`. The bundle keeps the parsed nodes
   of each document as its components, so the loader now finds each component's document by its
   node. A serial that Redocly added only because two queries ended alike (`new-api-2`) is chosen
   again for the new name, and Redocly's warning about that collision is dropped when the new
   names no longer collide.
2. **The base of a redirected document.** The loader follows redirects itself (decision 3), and
   Redocly reads only the body of the response, so it kept the requested URL as the document's
   URL: `/latest`, redirected to `/static/v1/root.yaml`, loaded `./schemas/pet.yaml` from
   `/schemas/`, a wrong file or a 404. RFC 3986 (section 5.1.3) takes the URL the document was
   retrieved from as the base. The fetch now records the final URL of each redirected document
   for its load, and the resolver names the document by it, for the root and for every `$ref`'d
   document; Redocly still finds the document by the requested URL in its cache. The `$ref`s
   resolved from it are then checked against the hosts, and get their configured headers, by the
   URLs they really have.

## Amendment (2026-11-11): a redirected document keeps the requested URL as its name

Amendment 2 above named a redirected document by its final URL. Redocly looks up the lint ignore
file by the name of a problem's document, and `redocly lint --generate-ignore-file` writes the
requested URL (Redocly's own resolver names a document by the URL it asked for), so the ignored
problems of `/dup`, redirected to `/deep/dup.yaml`, came back and failed the run. The document now
keeps the requested URL as its name, for the root and for every `$ref`'d document, and only the
base of its relative `$ref`s is the final URL: the resolver resolves a `$ref` against the final
URL of its document (`resolveExternalRef`). Its problems name the requested URL, as in
`redocly lint`. ADR-043 (amendment of 2026-11-11) records it with the other CLI decisions.

## Amendment (2026-11-17): a URL is found by the loader's rule, not by its `://`

The redaction found a URL by its `://` (amendment of 2026-11-09). The loader reads a location as a
URL by another rule (`hasUrlScheme`: a scheme it reads, `http:`, `https:` or `file:`, also without
`//`, or any scheme followed by `//`), so it fetched `http:host/api.yaml?key=…`, `http:/host/…`
and `http:\\host\…`, and every CLI line that named such a location showed its query: the line for
a written file, `CLI_INPUT_EXTRA`, `CLI_LOCATION_INVALID` (also for an API's `root`),
`CLI_OUTPUT_INVALID`, `CLI_CONFIG_NOT_FOUND` and `CLI_FLAG_INVALID`. In a message, a `://` in the
query of such a URL (`http:host/x?key=…&next=http://h`) started the URL there and showed `key`.

Decision: a location the user wrote is a URL by the same rule the loader uses (`hasUrlScheme`);
any other text is a path and stays as written, also when it holds a `://`. Its user info and query
are found as the URL standard reads the written text: after a special scheme (`http:`, `file:`,
...) any run of `/` and `\` comes before the authority, and a URL that parses has user info only
when the parser finds some, up to where the parser ends the authority (`\` too after a special
scheme). In free text a URL starts at a scheme at the start of a run of scheme characters that the
same rule takes for a URL, or at a `://` that no such scheme starts; a candidate inside a URL
already found is part of it. The scan stays linear: a scheme starts only at the start of a run,
and the rule reads only the scheme and the two characters after it.

Consequences: a `file:` URL with an empty path and a query (`-o file:?x`) shows `file:?***`, and a
path with a `://` in it (`specs/http://h/x.yaml?x`) keeps its text in `details`; in a message the
free-text scan still hides that query. An empty user info (`http://@host/`) is no longer shown as
`***@`, since nothing in it is secret.

## Amendment (2026-11-23): every URL in free text is read, however it is joined

The free-text scan ended a URL at a space, a double quote, an angle bracket or a single quote. The
URL standard percent-encodes the first three in every part of a serialized URL, but keeps `'` in
the user info and the path (and in the query of a URL of another scheme than `http(s)`, `ws(s)`,
`ftp` or `file`). Fetch refuses a URL with user info and names it in its normal form, so for
`http://tok:PA'SS@host/x` the scan saw `http://tok:PA`, which does not parse, and hid nothing. The
exact replace of a `$ref` as written (`hideRefSecrets`) caught the message only when the written
form was the normal form; an uppercase host, `/./`, non-ASCII characters, any redirect and the root
had no such backup. `http://host/it's.yaml?key=…` showed its query the same way.

A scan that lets `'` into a URL must still read URLs that a text joins: a YAML or JSON list
(`['http://h/a','http://tok:…@h2/b']`), `http://h/a,http://tok:…@h2/b`,
`http://h/a#/x','…?key=…`.
The scan skipped every URL start inside a URL it had read, so the second URL was read as the path
or fragment of the first, and showed its secrets; rc.16 had that hole for `,` and any other
character a URL may hold, the first draft of this fix also for quotes.

Decision (`src/domain/free-text-urls.ts`). The owner's rule: hiding too much beats showing a
secret, so where free text can not tell one URL from two, the scan hides. Where the URL standard
can tell, the scan reads as it does: a URL with no secret shows as it is.

1. A URL runs to the first space, double quote or angle bracket, which the URL standard encodes in
   every part of a URL. A single quote is a URL character. Closing punctuation at the end of the
   run (`.`, `,`, `:`, `;`, `!`, `?`, `'`, brackets of all three kinds, and so the opening of the
   next list item, `'],['`) is left to the text.
2. Every URL start the loader's rule accepts is read, also one inside another URL, and so is every
   `:` with a `/` or `\` after it (`node:/x`, `a://h`): such text may name an authority. A drive is
   not (`C:\x`, `C:/x`, `C:\\x` as JSON escapes it, also in `file:///C:/x`: one letter, then one
   slash or backslash, or an escaped backslash, and no other). A scheme the loader reads without
   `//` (`http:`, `https:`, `file:`) starts a URL wherever it stands, also glued to a word, a digit
   or `%40` before it (`yhttp:\\h`, `1http:\\h`, `-https:h`): text glued to a URL must not hide it.
   So do `ws:`, `wss:` and `ftp:` with a slash after them (`LNws://u:p@h`, which the scheme of the
   whole word, `lnws:`, reads as a path).
3. The user info is read as the URL standard reads it when the scheme and the authority parse: the
   authority starts after the slashes (any run for a special scheme, two for `file:`, `//` for
   another scheme) and ends at the first `/` (also `\` for a special scheme), `?` or `#`, and the
   user info ends at its last `@`. So a path with an `@` shows as it is
   (`https://unpkg.com/@scope/pkg@1.0.0/x`, `file:///C:/x/@scope/a.yaml`, a stack trace), and a
   URL agrees with the one-location rule (url-secrets.ts). An authority that does not parse may
   hold a `/`, `:/` or another URL in its user info (`http://tok:pa/ss@h/x`), so there the user
   info runs to the last `@` before the query or the fragment; a bare `:/` (`node:/x@y`) has no
   scheme to parse with, so it is read so too. An authority that a later URL start cuts counts as
   one that does not parse (point 7).
4. The query runs from its `?` to the fragment or the end of the run. A query may hold `','`, a
   quote and a URL (`?next=http://h/b`, `?k='TOKEN.http://h2/y'`), so whatever a list joins after
   a query without a space is hidden with it; a space before the next item keeps it shown.
5. A URL start in the user info or the query is hidden with that URL. One in the host, the path
   or the fragment starts a new URL and ends the one before.
6. Hiding works on positions of the original text: each URL names the ranges of its user info and
   its query, and every range is replaced by `***`. A URL read wrongly can only hide more.
7. The scan stays linear: all URL starts of one run share its end; the next `?`, `#`, authority
   end and the last `@` before a position come from searches that remember what they found
   (`text-search.ts`); and an authority is parsed only up to the next URL start, so the parsed
   authorities never overlap. One that a start cuts (`http://tokhttp:SECRET/x@h`) may parse where
   the whole one does not, so it counts as one that does not.

The scan, the backstop, the URL starts and the hiding of ranges read the text only through
`ScannedText` (`scanned-text.ts`), and the text never leaves it as a string: its fields are private
(`#`), and each method gives a match (`{index, end}`), a number or a boolean. Its reads are a
search for a pattern from a position (`find`), a test of a sticky pattern at one place (`isAt`), a
search for a set of characters (`indexOfAny`, `isAnyAt`, through a `CharacterClass` made from a
pattern of one character class), a literal at one place (`startsWith`), the last literal in a part
(`lastIndexIn`), a rule of url-syntax.ts on parts of the text (`holds`, which reads them as plain
text, as the URL parser needs) and the text with ranges hidden (`withHidden`). Each read counts
from where it starts to where it ends, plus one: a match counts to its end, a global search that
finds nothing to the end of the text, a sticky test that fails one character, a part its length.
What the modules find (the URL starts, the ranges) they read through a `ScannedList`, one count
for each item. The one place where a string enters is `redactedText`, which `redactUrlSecrets`
calls with the message; the one place a string leaves is the hidden text it builds.

What these checks guard against: a contributor who writes, by mistake, a loop that reads the text
again, or a pattern that reads more than it matches. They do not try to stop code written to beat
them, such as a `RegExp` subclass with its own `exec`, a rule that hides a loop behind a getter, or
work on copies of what the scan found (a list of ranges searched again for each range); review
catches that. Within this model each check is plain and exact.

What the count is worth depends on the patterns. Each pattern and character set the modules use is
a named constant of `url-patterns.ts`, which declares no class, and each is a plain `RegExp` or
`CharacterClass` (its prototype is checked). Each pattern of url-patterns.ts and url-syntax.ts, and
any regular expression literal in them or in the reading modules, must be rated safe by recheck
(pinned 4.6.2, its pure JavaScript backend, seed 1), both by automata theory where it can and by
its fuzzer, which also finds a bounded choice that blows up (`(?:a|a){0,22}b`). recheck rates one
try of a pattern on one input; it does not see a pattern tried at every place of a long text, nor
a try that reads past the end it reports. A shape rule (`pattern-shape.ts`, tested in
`url-patterns.test.ts`) covers that: a quantifier applies to one character, class or escape, never
to a group; a bounded one repeats at most 8 times; an unbounded one (`*`, `+`, `{n,}`) stands only
in a global pattern that is not sticky, outside any group (so never in a lookaround), alone in its
alternative, on a class that a lookbehind at the start of that alternative refuses, with at most
one character, class or escape after it that shares no character with the run (`URL_STARTS`,
`(?<![a-z\d+.-])[a-z][a-z\d+.-]+:`). A try enters such a run only at its start and reads at most
one character past it, all before the end that the search counts, so the count holds what the
engine reads, but for a fixed factor. A sticky test counts its match, or one character when it
fails; it may not hold an unbounded run, since a failed try would then read the run and count one.
A long run that has no such guard is a search for its end (`indexOfAny`), never a quantifier. A
character set reads exactly up to the character it finds; a set of one literal (`@`) is found with
`indexOf`.

A test with the TypeScript checker (`reading-guard.ts`, run by `free-text-reading.test.ts`) holds
the reading modules to that: no expression in them holds text, which counts a string, a `String`
object, a type parameter whose constraint is one, and a type that holds one (`string[]` from
`split`, `[string, unknown][]` from `Object.entries`); none has the type `any` or `unknown`; no list
of URL starts is an array; no regex literal, no `new RegExp`, no global that could read around the
count (`String`, `Reflect`, `Function`), no `call`, `apply`, `bind` or `prototype`; no member of a
pattern or a character set is read; no `ScannedText`, `ScannedList` or `CharacterClass` is built; a
pattern comes from url-patterns.ts; they import only each other, url-patterns.ts, url-syntax.ts and
scanned-text.ts; a rule of url-syntax.ts is only handed to `holds`, never called; and of
`redactUrlSecrets` only the body, exactly `return redactedText(message, urlSecretRanges);`, is left
out of the check, not its parameters or their defaults. url-syntax.ts is checked too, as the module
of rules that get parts as strings: no `let` or `var`, no assignment or update, no import, and in a
function no loop, no inner function, no regex literal, no spread, no member or index of a string,
and no call but `URL.canParse`, so a rule reads each part once and keeps nothing. scanned-text.ts,
which holds the text, is held to the list of the reads of text that its counted methods make
(`boundary-guard.ts`), so a new read there fails until its cost is weighed. The test checks 50 ways
around these rules, among them the 18 of the ninth review and the 10 that the tenth found missed,
and each fails it for its reason. A test of `ScannedText` checks the list of its members, so a new
method fails until its count is tested.

The work tests repeat each of 41 units (a run with no end, many URL starts in one run, many `@`,
`?` or marks, runs apart) to about 10,000 characters and to four times that, for the whole
redaction, for the backstop alone, and for the backstop with the queries left to it, and check
that the reads stay within 30 per character (the most is 23, for `http://a@b@c `) and grow at most
4.4 times (a linear scan reads 4 times as much, a quadratic one 16 times; the most is 4.0002). A
count does not depend on the machine's load, as a clock does. It catches any loop that reads the
text or a list again from an earlier place: a search that starts over from 0, a run end read again
for each start, the URL starts built again for each URL or walked from the first one, ranges read
back from the first one for each range. It does not catch work that reads neither, such as
copying a list over and over; the scan keeps no list that grows with each URL (it hands its ranges
on one URL at a time), and the ranges are sorted and merged once. A change inside `ScannedText`
changes the count itself; its own tests check what each read counts.

A backstop, `src/domain/url-secret-backstop.ts`, runs on the text the scan made, at the one place
all free text is redacted (`urlSecretRanges`, behind `redactUrlSecrets`, which builds every typed
error's message, `details` and `cause`, and every log line). It does not read URLs; it holds two
plain rules:

- In a part without whitespace, `"`, `<`, `>`, `?` or `#`, after each `:/` or `:\` that is no
  drive, the user info shows as `***` (unless it is `***`, empty or a lone `:`). Where the scheme
  spelled before the mark and the authority after it parse, the user info is what the URL standard
  reads, as in point 3; where they do not, it is all the text from the mark to the last `@` of the
  part, so a user info that does not parse shows as `***` whatever it holds, `/` included.
- In a run without whitespace, `"`, `<` or `>`, after a URL mark (`:/`, `:\` or a read scheme) and
  before a `#` that follows it, a `?` must be followed by `***` and then by a `#` or the end of
  the run (less its closing punctuation); else the rest of the run after the `?` is hidden. So a
  query, and anything joined after it, shows as `***` whatever the scan read.

Its ranges are read back as positions of the original text and merged with the scan's, so it only
hides more. The first rule reads from each mark; the second from the first URL mark of each run, so
a run with no mark, such as plain words or `a?b`, costs one search for marks; after a `#` it
searches for the next mark. Each part of the text is read at most twice. Invariant: the scan
alone (`scannedUrlSecretRanges`) must never leave text that the backstop finds; the property test
checks it on the scan's own output, so a weaker scan fails the test even though the backstop would
hide its miss. The backstop is never weakened to fit the scan.

A YAML parser's code excerpt (js-yaml `mark.snippet`, repeated in the error's message and stack)
cuts each line to a window, so ` ... aaaa:SECRET@h/y` holds no scheme. The cause walk hides it by
position (`src/domain/code-excerpt-secrets.ts`): the window of each line is worked out again as the
parser cuts it, the URL secrets of the whole source line are hidden where they fall in the window,
and a line that does not come out as the parser printed it is hidden whole.

Typed errors now hide URL secrets in `details` too, by the walk the `cause` uses: every text at any
depth. A detail that is one location (`ref` of `SCHEMA_REF_FORBIDDEN`, `source`, `file`,
`configPath`) gets both passes: the one-location rule, then the walk, as the message does. A
detail could hold more than one URL (`SCHEMA_SOURCE_INVALID`, a YAML string
`http://h/x see http://tok:…@h2/y`, a `$ref` `https://h/a b http://tok:…@h2/y`), and a redaction
of one location missed the second. Since free text reads a URL as the URL standard does where it
parses, the walk leaves a location without a second URL as it is. A string
source that is only a YAML string scalar (a URL with a space in it, so no location by
`locationInText`) is shown as that URL with its secrets hidden, and its other URLs are hidden before
it is cut to 200 characters.

Regression of the first draft: letting `'` into a URL (point 1) without point 2 made
`'http://h/a','http://tok:…@h2/b'` one URL, whose path held the second, and the scan skipped every
start inside a URL it had read; rc.16 ended the first URL at the quote. The draft's tests and fuzz
joined URLs only with spaces, so no generated text had two URLs in one run. The guard is the seeded
property test below, which fails on the draft and on rc.16.

Regression of the second draft: the host was read only up to the next URL start, and whether it
parses was decided on that cut host. `http://tokhttp:SECRET/x@h/y` was read as the host `tokhttp`,
which parses, so the user info was the empty part before it and the password showed; rc.16 hid it
by the rule for authorities that do not parse. The property test generated only URLs the URL
standard serializes, never an authority that does not parse, and the hunt fuzz found none. The
guard now also generates URLs as a user may write them (unparsed authorities, glued schemes, `://`
in the user info, digit ports, `%40`, IPv6 junk) with an oracle independent of the scan: what the
URL standard reads as user info or query, or, when the URL does not parse, what the loader's rule
for one URL hides. It fails on the second draft and on rc.16.

Regression of the fourth draft: the user info ran to the last `@` before the query for every
URL, whether its authority parsed or not, and every `:/` or `:\` started a URL. Real messages
showed a wrong host: `Refused to load https://unpkg.com/@scope/pkg@1.0.0/openapi.yaml` showed
`https://***@1.0.0/openapi.yaml`, also in `details.ref`; `C:\Users\me\node_modules\@scope\x.yaml`
and stack frames showed `C:\***@scope\…`; rc.16 showed all of them as they are. The tests and the
fuzz checked only that no secret shows, never that text without one stays the same. The guards:
`test/domain/free-text-urls-unchanged.property.test.ts` generates URLs with `@` in their paths and
no user info or query, and drive and POSIX paths, and checks that they show as they are; it also
checks that free text and the one-location rule hide the same in one URL. Both fail on the fourth
draft. Unit tests hold every reported message, and an API test holds `details.ref` of a refused
`$ref` to a scoped package.

Regression of the fifth draft: to keep `details.ref` right, a detail that is one location was
hidden by the one-location rule only, never by the free-text walk. A `$ref` that held a second
URL after a space (`https://h/a b http://tok:…@h2/x.yaml`) then showed its user info in
`details.ref` while the message hid it; rc.16 hid it in both. The cause of the wrong host was the
free-text rule itself, which the fourth draft's fix had already changed, so the split was not
needed and is gone: a location detail gets both passes again. The tests checked a location
detail only with one URL in it. The guard, `test/api/location-details-secrets.test.ts`, gives
every error kind with a location (`ref`, `refs[].ref` and `refs[].source`, `source`, `file`,
`configPath`, the `text` of `SCHEMA_SOURCE_INVALID`) a second URL with user info after a space
and glued, and checks that `details` hides it as the message does; it fails on the fifth draft.

One letter before `//` is a URL scheme by the loader's rule (`hasUrlScheme`), as a longer scheme is:
`c://h/x`, `C://h/x` and `c:///x` are URLs of the scheme `c:`, which the generator does not read, so
a location written so is refused (`Refused to load c://***@h/x.yaml`) with a hint to write a Windows
path as `C:/specs/a.yaml` or `file:///C:/specs/a.yaml`. Before, the loader read such text as a path,
and a secret in it showed in the loader's file error; so `C://specs/a.yaml`, a drive with a doubled
slash, is no longer read as a Windows path. The rule serves every location, so each refuses such a
URL: the schema argument, a `root` and a string source (`SCHEMA_SOURCE_INVALID`), a `$ref`
(`SCHEMA_REF_FORBIDDEN`), `-o` and an API's `output` (`CLI_OUTPUT_INVALID`), `--local-ref-root` and
`--redocly` (`CLI_FLAG_INVALID`), an API's `localRefRoot` (`CLI_CONFIG_INVALID`), and the `cwd` and
`localRefRoot` options (`OPTION_INVALID`). Such a URL that does not parse (`C://[::1/x`) fails
every location of the CLI with `CLI_LOCATION_INVALID` (exit 2) and the same hint, as any URL that
does not parse does (ADR-043, point 3): the schema argument, stdin, an API's `root`, `-o` and an
API's `output`, `--local-ref-root` and an API's `localRefRoot`, and `--redocly`; a `$ref` written
so fails with `SCHEMA_REF_FORBIDDEN` (exit 3) and the hint. rc.16, run on each, failed the schema
argument and a `root` with `SCHEMA_LOAD_FAILED` (exit 3) and showed the user info (`u:p`) in the
file error, stdin with `SCHEMA_SOURCE_INVALID` (exit 3) with the user info hidden, a `$ref` with
`SCHEMA_INVALID` and the user info shown, and `--redocly` with `CLI_CONFIG_NOT_FOUND`; it read
`-o`, `--local-ref-root`, an API's `output` and an API's `localRefRoot` as paths (exit 0). In the
Node API it fails a string, stream or `Buffer` source with `SCHEMA_SOURCE_INVALID` and
`details.reason: "url"`, and the `cwd` and `localRefRoot` options with `OPTION_INVALID`, each
with the hint. rc.16 gave such a source `details.reason: "path"` and showed the user info in
`details.text`, and read the two options as paths. drive-hint-locations.test.ts runs every
location input of both with `C://u:…@[::1/x`. Each adds the hint from one place,
`withDriveHint` in location-text.ts, so all say the same; each shows the location with the
one-location rule, so a secret in it is hidden. `--redocly` with a URL that names no local file used
to fail with `CLI_CONFIG_NOT_FOUND`, which hid that it was read as a URL; it now fails with
`CLI_FLAG_INVALID` and says so, and one that does not parse fails with `CLI_LOCATION_INVALID`
(`--redocly http://[::1/x is not a valid URL`), naming the flag, as `--local-ref-root` and `-o` now
do. A refused root shows as it was written, as a refused `$ref` does, so its scheme keeps the case
the user wrote (`S3://…`, not `s3://…`).

Free text reads such a URL as a bare `:/` whose authority does not parse, as rc.16 did, and the
one-location rule reads a one-letter scheme the same way: its user info runs to the last `@` before
the query (`c://u@h/a@b` shows `c://***@b`). A drive is one letter, then one slash or backslash or a
backslash escaped as JSON and quoted YAML write it (`C:\x`, `C:/x`, `C:\\x`), and then no other
separator; it stays a path for the loader and in both rules. One letter before two other separators
(`c:/\x`, `c:\/x`, `c:\\\x`) is neither: the loader reads it as a path, free text as a bare `:/`.
The rule-agreement property test generates one-letter schemes, and the unchanged-text property test
generates escaped drive paths. one-letter-schemes.test.ts runs every location above with
`C://tok:…@h/…` and checks the error code, the hint and that the secret is hidden.

Test gap of the third draft: the property test ran the backstop on the output of
`redactUrlSecrets`, which already holds the backstop's ranges, so it could not fail: with the scan's
query hiding turned off it still passed. It now runs the backstop on what the scan alone hides, and
that mutant fails it.

Consequences: a path in `details` with a `://` and a `?` in it (`specs/http://h/x.yaml?x`) now shows
`?***` there too, as messages already did (amendment of 2026-11-17). A `]`, `}` or `[` at the end
of a URL is read as the text's, as `)` already was. Over-hiding that is accepted, and all of it:

- an authority that does not parse: all of it to the last `@` before the query
  (`http://tok:pa/ss@h/x@y` shows `http://***@y`), also after a bare `:/` with no scheme the URL
  parser reads (`error at node:/internal@x` shows `node:/***@x`, an scp-style
  `user@host:/path/@x` shows `user@host:/***@x`, one letter and two slashes `c://u@h/a@b` shows
  `c://***@b`), and when a later URL start cuts
  it (`http://tok:pw@h,http://tok:pw@h2/b` shows `http://***@h2/b`);
- text joined to a query without a space: a hidden query hides the rest of the run up to the
  fragment (`'http://h/a?k=1','http://h2/b'` shows `'http://h/a?***'`), and a `?` that follows a
  URL mark in one word reads as a query (`myhttp:proxy?mode=fast` shows `myhttp:proxy?***`, and
  `C:\x?y` shows `C:\x?***`; a Windows file name can not hold `?`).

The URL syntax both passes read (`SPECIAL_SCHEMES`, the authority ends, `?`, `#`, `@`, `***`, the
closing punctuation) lives in one module, `src/domain/url-syntax.ts`.

Fuzzing: `test/domain/free-text-urls.property.test.ts` checks, from fixed seeds, 4,000 messages
of URLs as written (see the second regression), 4,000 messages of one to three URLs serialized by
the URL standard (user info and queries of every printable ASCII character and non-ASCII ones, with
or without query and fragment, joined by `','`, `';'`, `'`, `']`, `'],['`, `,`, a space, a newline
or nothing, and wrapped in YAML and JSON lists, quotes and sentences), and that the backstop finds
nothing in what the scan alone hides: no secret survives.
`test/domain/free-text-urls-unchanged.property.test.ts` checks the other way (see the fourth
regression). Locally 150,000 messages of each test from four other seeds pass. The review's
independent fuzzers (seeds 99 and 7, 300,000 messages each, and the class and rc.15 fuzzers) leave
no secret (rc.16: 80,308 and 80,101), and nothing that rc.16 hid shows. Some text that only rc.15
hid shows, by choice: text after a backslash or after a scheme glued to a word, which rc.15 read
as user info (`http://h\tok@x`, `file://\tok@x/a`). The URL standard reads it as host or path,
not as credentials, and hiding it would hide real paths (`C:\Users\@scope`, `/@scope/pkg@1.0.0`).
Loading random URLs as a `URL` root, a string root and a `$ref` (no network), redirects to such
URLs, and YAML parse errors with URLs in long lines, leave none in the message, `details`, `cause`
and `util.inspect` of the error.

Speed (4 MB of text, this branch vs rc.16, the two run in turn in one batch, best of nine, on one
busy machine). Each ratio is the range of six such batches, three of the eleventh review and three
of this branch, since the load of the machine moves each run. Within 1.6 times: text full of URLs
with user info and a query ×1.3 to ×1.6 (about 240 vs 165 ms, as such an authority is checked with
`URL.canParse`), `x://a ` ×1.0 to ×1.2, `http://a@b@c ` ×1.2 to ×1.4, plain prose ×1.1 to ×1.2,
`a?b ` ×1.3 to ×1.5 (8 vs 6 ms), quoted URLs joined by commas ×0.86, unpkg URLs with `@` in the
path ×1.07. The shapes that take longer, worst first, each with the leak its extra work closes:

- `:/a@` repeated: ×8 to ×11 (50 to 67 ms vs 6 to 7 ms). rc.16 read no `:/` that is not `://`,
  so `node:/tok:SECRET@h/x` showed its secret; now each `:/` (a million) is a URL start whose user
  info is read and hidden, and the backstop reads each mark again.
- `C:\a@b ` repeated: ×8 to ×10 (74 to 84 vs 8 to 10 ms), and `c:\\a@b ` ×7 to ×7.5. rc.16 read
  no `:\`, so `s3:\\tok:SECRET@h/x` showed; now each `:\` is checked for a drive, by the scan and
  by the backstop, and a drive, also one escaped as JSON writes it, stays a path.
- `http:` repeated without a slash: ×4.6 to ×6.9 (92 to 116 vs 20 to 22 ms). Both read each
  `http:` (800,000) as a URL start. The branch also tells its kind with three sticky tests (a
  scheme the loader reads, a special scheme, `file:`), since a special scheme reads `\` as `/` and
  a `file:` URL may have no host, and it searches the text once more for read schemes glued to a
  word: rc.16 showed `yhttp:host/x?key=SECRET` and `1http:\\host/x?key=SECRET`.
- `s3://a:\` repeated: ×5 to ×6.5 (78 to 96 vs 15 to 20 ms): two marks a unit, and the `:\` one
  is checked for a drive, as above.
- `http://[` ×4.4 to ×5.9, `://` ×4.7 to ×4.9 and `1a://` ×3.9 to ×4.7 repeated (63 to 149 vs
  15 to 33 ms). Both read each of these URL starts. The branch also runs the backstop over each
  mark, which hides a user info that the URL scan does not reach (rc.16 showed
  `x://h/a?***#://tok:SECRET2@h`), and makes each read through the counted reader. The profile
  shows no single cost: the start records, the counted reads and the garbage of the matches each
  take a tenth to a sixth of the time.
- `LNws:/` repeated: ×3 to ×4.1 (152 to 182 vs 46 to 61 ms). rc.16 read no `:/` with one slash,
  so `ws:/tok:SECRET@h` and `LNws:/tok:SECRET@h` showed; now each is a URL start and a mark.
- URLs joined by commas without a space (`http://h/a,http://h/b?x,`): ×2.3 to ×2.5 (30 to 37 vs
  14 to 16 ms). rc.16 read the second URL as part of the first, so
  `http://h/a,http://tok:SECRET@h2/b` showed its secret; now each unit has two URL starts in one
  run.

Every shape takes at most about 180 ms at 4 MB, and the work tests show that each grows linearly.
One cheap change with the same output was taken: a set of one literal character (`@`, `?`, `#`)
is found with `indexOf` instead of its pattern. Others were tried in the profile and found none:
the cost is spread over the work for each URL start and mark.

A 20 MB YAML document with a parse error took 1.3 s vs 0.9 s in the last draft, peak heap
+118 MB vs +217 MB. Text where every word looks like a URL with a secret (`x:/a@b?c`) takes about
0.5 s, as each word is hidden; rc.16 read none of them as a URL.
