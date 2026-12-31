# ADR-031: A `$ref` resolution check before Redocly lints and bundles

- Status: Accepted
- Date: 2026-11-06

## Context

Redocly's `resolveDocument` (1.34.22, and the same loop in 2.76) collects one promise per `$ref`
lookup and waits with `Promise.all` until no new lookups appear. `Promise.all` stops at the first
rejection. Lookups that were still running, or that started after it (the walk of a document that
was still loading), are never awaited. When one of them fails as well, its rejection is unhandled.

A lookup fails for three reasons, which the loader already turns into typed errors (ADR-011): a
`$ref` chain that points back to itself ("Self-referencing circular pointer"), a malformed percent
escape (`URIError`), and a key named like an `Object.prototype` method (`TypeError`). When the
failure is reached from two documents, for example a root schema that is a `$ref` to itself and an
external file that refers to it, the first failure became the typed error and the second one an
unhandled rejection:

- the CLI printed the typed error, then Node.js printed a stack trace and exited with 1, the exit
  code of stale `--check` output, instead of 3;
- the Node API rejected correctly, and the unhandled rejection then ended the user's process.

The loop is inside Redocly; `lintDocument` and `bundle` call it directly and take no other
resolver. A dependency patch (`pnpm patch`) does not reach users' installs. A process-wide
`unhandledRejection` listener would change how the user's own rejections are handled.

## Decision

1. Before it lints or bundles, the loader runs its own resolution walk
   (`adapters/redocly-loader/ref-resolution-check.ts`). It is a port of Redocly's
   `resolveDocument`: the same types (from the same Redocly config), the same nodes, the same
   errors. It waits for every lookup with `Promise.allSettled` and only then throws the first
   failure: the one from the root walk, else the first lookup in start order.
2. Documents load through the same resolver, so Redocly's lint and bundle reuse the cache and
   read nothing twice. When the check passes, Redocly's own walk meets no failing lookup.
3. The port follows Redocly 1.34; the review trigger below names when it must be compared again.
   An upstream report of the loop is a separate, outward step.

## Alternatives

| Option | Pros | Cons |
| --- | --- | --- |
| Port of the walk that waits for every lookup (chosen) | Exact: same nodes and errors; no global state; about 1% of a run on the GitHub API document | About 300 lines that follow a dependency's internals |
| Patch the dependency (`pnpm patch`) | One-line fix | Applies to this repository only, not to users' installs |
| Process-wide `unhandledRejection` listener during a load | Small | Changes the handling of the user's own rejections while it is installed; the CLI and the Node API share the loader |
| Check only the three failure kinds up front, on the raw documents | No port | Not exact: Redocly does not follow a `$ref` inside example data, so the check would reject valid documents or miss cross-file cycles |
| Wait for an upstream fix | No code | 1.x is in archive mode; users' processes crash until then |

## Consequences

- The three failures above give one typed error, exit code 3 in the CLI, and no unhandled
  rejection, whichever document they are in.
- Every load walks the documents once more; measured on `examples/github-api.yaml`, the run time
  stays within noise (1.1 s).
- A Redocly config with preprocessors that add `$ref`s is checked as written, before the
  preprocessors run; Redocly resolves the added refs itself, as before.

## Amendment (2026-12-30): node types without inherited members

Redocly looks up the type of a key with `type.properties[key]` in a plain object. For a key named like
a member of `Object.prototype` it finds that member. So a `$ref` under `constructor` or `toString`
was taken for a scalar and replaced by a copy of its target, without end when a schema refers to
itself there (the process ran out of memory), and `valueOf` and most others threw a `TypeError`.

1. The check, the lint and the bundle get one set of node types (`node-types.ts`), made from Redocly's
   after the user's config extended them. Each type's `properties` has an own `__proto__` entry, a
   prototype of ours; Redocly copies the entries by assignment, which gives its lookup table that
   prototype. A member found there and called with no `this`, as Redocly calls a type function, gives
   the type of a key that the type does not list; called on the properties by a user's rule
   (`type.properties.hasOwnProperty("get")`) it does what the member of an object does. Neither
   `Object.prototype` nor an object the user's code shares is changed. A field that a user's type
   leaves out stays missing, and an own type for an operation stays the operation's type; only an
   operation without a value (ADR-011) gets a type that no rule visits by its name. A list under such
   a key that the type does not list is not read, as before: what it holds never failed.
2. Redocly makes the types of values it does not know (`x-` keys, examples, undefined keywords)
   itself, and they cannot be replaced. Which keys fail there depends on their values, so no list
   says it: the walk of this check takes the step Redocly takes, and a step that throws a `TypeError`
   is `SCHEMA_KEY_UNSUPPORTED` (`unsupported-keys.ts`). A value that Redocly takes for a type can also
   fail in the lint or the bundle only, and so can a key next to a `$ref` whose target does not have
   it. After a `TypeError` there, and only if a key named so was met in such a value,
   Redocly's walk is run once more without any rule (`visitorless-walk.ts`): if it fails too, the
   error names the keys, else it came from the user's code and passes through. A test compares the
   refusals with Redocly's own for each name, 14 values and four places.
3. A `$ref` to a missing schema with such a name still resolves to the inherited member, as in
   Redocly: the same text in an example is data and must not fail.

Rejected: an own entry with the value `undefined` for each name. Redocly walks every listed property,
so it would read the inherited member from each node.

## Review trigger

A Redocly update changes `lib/resolve.js` (compare the port), the move to Redocly 2.x (ADR-005), or
an upstream release that awaits every lookup (then the check can go).
