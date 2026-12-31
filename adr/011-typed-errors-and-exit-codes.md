# ADR-011: Typed errors with stable codes, and CLI exit codes

- Status: Accepted
- Date: 2026-11-02

## Context

ENGINEERING_PLAN 4.6 asks for typed errors with a stable `code` and structured `details`, and for a CLI that
maps codes to messages and exit codes (task 7.2). Before this decision:

- The schema loader threw plain `Error`s, and passed reader and parser errors (`ENOENT`, JSON and YAML syntax
  errors) through unchanged. The ported transformers had their own `Error` subclasses without codes.
- The CLI printed a message, then threw; Node exited with code 1 through the unhandled rejection and printed a
  stack trace after the message. `--check` with stale output exited with 1 on purpose. No exit code was
  documented.
- Users of the Node API match on messages: the inherited tests do (`toThrowError("Unsupported OpenAPI version:
  2.0")`), so messages are part of what a drop-in replacement keeps.

## Decision

1. **One base class.** `OpenAPITypesafeError` (`src/domain/errors.ts`) carries `code`, `details` (plain,
   JSON-serializable facts) and the standard `cause`. It is exported with `ERROR_CODES`, the `ErrorCode` type
   and `isOpenAPITypesafeError()`, which also accepts the same shape from another copy of the class (the CJS
   and ESM builds are separate copies).
2. **A closed set of codes.** `ERROR_CODES` lists every code. The existing error classes keep their names and
   extend the base. Loader failures are created by small factory functions (`lib/schema-load-errors.ts`);
   a new class per code is not needed, because code is the discriminator.
3. **Messages do not change.** Every typed error keeps the original message. A wrapped reader or parser error
   uses the original error's message and keeps it as `cause`. The code doubles as the message key for a
   future localized CLI (CODING_PRINCIPLES §7.8); the Node API keeps English messages.
4. **Bugs stay untyped.** A broken invariant (`assertNever`, an invalid IR constructor argument) is a plain
   `Error`.
5. **The CLI maps every code.** `src/cli/cli-errors.ts` has an exhaustive `Record<ErrorCode, …>` table, so a
   new code does not compile until the CLI handles it. Exit codes: `0` success, `1` stale output with
   `--check` (as before), `2` usage or configuration, `3` input document, `4` output files, `70` unexpected
   error (sysexits `EX_SOFTWARE`), with the stack trace. The CLI prints one line: the message and the code.
   For `SCHEMA_INVALID` the problems were printed while linting, so the line only counts them.
6. Documented in `docs/cli.md` (exit codes) and `docs/node.md` (errors).

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| Chosen: one base class, closed code set, original messages, exhaustive CLI table | Programs decide by code; messages stay compatible; the compiler finds unhandled codes | Two places to touch for a new code (the code list and the CLI table) |
| One class per code | `instanceof` checks per failure | Many tiny classes; `instanceof` breaks across the CJS and ESM copies anyway |
| New, clearer messages | Better text | Breaks users and tests that match on messages; a drop-in must not |
| Keep exit code 1 for every failure | No change for scripts that test for 1 | Scripts cannot tell a stale `--check` from a broken schema; failures print a stack trace |

## Consequences

- A failure that used to exit with 1 (through the unhandled rejection) now exits with 2, 3, 4 or 70. Scripts
  that test for a non-zero code are unaffected; `--check` keeps exit code 1 for stale output. The changeset
  says so.
- Errors thrown by the Node API for unreadable sources and documents are now `OpenAPITypesafeError`s; the
  original reader or parser error is the `cause`, and the message is unchanged. Code that checked
  `error.code === "ENOENT"` must read `error.cause.code`.
- Task 7.3 moves `bin/cli.js` into `src/cli/`; the error table is already there.

## Review trigger

- A user reports a script that depends on exit code 1 for a failure other than `--check`, or
- the CLI gets localized messages (then the code becomes the message key), or
- 2.0 planning starts.

## Amendment (2026-12-30): every version Redocly does not read is a typed error

`assertOpenAPI3` compared the major version as a number, so `openapi: 3.0` without quotes (a YAML
number), `["3.0.3"]`, `"3"` and `"3.5.0"` passed it. Redocly reads the text of the version, and threw
a plain `Error` for them: exit code `70`, a stack trace and "please report", for an error in the
document. The check now accepts just the texts Redocly accepts (they start with `3.0`, `3.1` or
`3.2`), and any other value fails with `SCHEMA_VERSION_UNSUPPORTED`. The original message stays for a
version that is text or another major version; a value that is no text gets a message of its own,
which asks for the full version in quotes. Turning the number into text was rejected: `3.10` and
`3.1` are one number, and other tools refuse such a document.

## Amendment (2026-12-30, second): values of a wrong kind name their place

A parameter that is a name (`parameters: [id]`), a number as an `operationId` or `allOf: 3` pass the
default lint and ended in a `TypeError` of Redocly or of the transform: exit code `70` and a stack
trace that says nothing about the place. They now fail with `SCHEMA_OBJECT_INVALID`, as a schema that
is no object does: `Expected a string, received number at #/paths/~1a/get/operationId`.

1. **The code that reads a value checks it** (`domain/openapi/document-reads.ts`), so the error is
   about the value the run failed on. The reads accept what the generator always read past
   (`parameters:` without a value, a number where a map belongs), so a document that has types keeps
   them.
2. **The reader knows the object that holds the value, not its place.** It throws with that object
   and the key, and the run finds the object in its document by identity (`withPlacesNamed`). A copy
   the generator makes of a document object remembers its original (`derivedFrom`). An object that is
   not in the document (a callback made it) has no place, and the message names only the key.
3. **Only these errors get a place.** A `TypeError` of a callback, of a Redocly plugin or of a bug
   reaches the caller as it was thrown.
4. **An operation without a value (`get:`) is no operation.** YAML's null means that the field is
   absent, and openapi-typescript 7.13 types the method as `never` from its CLI. Redocly's rules for
   operations read fields of it, so the lint gives it a type of its own that they do not visit
   (`node-types.ts`), for the default config and the user's.
   The same holds for every optional field that openapi-typescript read as absent (`properties:`,
   `items:`). Two it failed on with a `TypeError` are errors that name the place: a `mapping:` without
   a value, and an `additionalProperties:` without one next to `properties`. The types of the
   document objects allow `null` in an optional field, so the compiler asks each reader to use
   `isAbsent`, and a test sets each field of a complete document to `null` in turn and compares the
   types with those of openapi-typescript (`test/print-parity/null-fields.test.ts`).
5. **Before the document is bundled the place is in the file that has the value**, which the message
   names (`at #/get/... in path.yaml`). After that it is the place that the `$ref`s lead to.

Rejected: searching the document for a wrong value after a `TypeError`. It named the first odd value
of the document, such as an `x-` key under `paths`, where the run had failed on another one or in a
callback. Checking each document first was rejected too: it refuses documents that have types today.
