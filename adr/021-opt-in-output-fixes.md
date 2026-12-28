# ADR-021: Opt-in output fixes are named values of one `fix` option

- Status: Accepted
- Date: 2026-11-03

## Context

Six roadmap steps fix the output of valid schemas (`docs/internal/research/roadmap-plan.md`, R6, R8, R9, R11,
R12, R13). Today's output for them compiles but is wrong or incomplete:

| Step | Today | Fixed |
| --- | --- | --- |
| R6 | an `allOf` member `{ required: [name] }` adds `& Record<string, never>` | `name` becomes required |
| R8 | `properties` next to `anyOf` become one more union member | an intersection with the union |
| R9 | `--array-length` with `minItems: 1`, nested arrays, `min..max` ranges gives wrong tuples | the right tuples |
| R11 | `unevaluatedProperties` is ignored | it is typed |
| R12 | a schema named by a parent `mapping` and a discriminated `oneOf` gets both values (`never`) | one value |
| R13 | `--root-types-no-schema-prefix`: of `Void` and `void` only the last gets an alias | numbered aliases |

Changing the output of a valid schema breaks the drop-in promise of 1.x: a project that upgrades
from openapi-typescript 7.13 gets other types and may stop compiling (plan §3, ADR-020 for the
one exception, OpenAPI 3.2). So each fix must be opt-in in 1.x.

Upstream has no flag to follow: its open PRs for these issues (#2850, #2858, #2608, #2546,
#2330, #2880) change the default output. Texts in `.logs/roadmap/R5/`.

The options today are booleans that switch a feature (`--enum`, `--immutable`, `--array-length`),
the same in three places: CLI flags, the Node API, and `x-openapi-ts` in `redocly.yaml`.

## Decision

1. **One option, a list of fix names.** CLI `--fix <names>` (comma-separated, repeatable), Node
   API `fix?: readonly OutputFix[]`, `redocly.yaml` `x-openapi-ts.fix: [names]`. The name is the
   same in all three, like the other options. `OutputFix` is a string-literal union, exported
   with an `OUTPUT_FIXES` list.
2. **Names** are kebab-case and name the schema construct, not an issue number:
   `allof-required` (R6), `anyof-properties` (R8), `array-length-tuples` (R9),
   `unevaluated-properties` (R11), `discriminator-values` (R12), `root-type-numbering` (R13).
   A step may rename its fix before the first release that has it; after that a name is stable.
3. **`all`** turns on every fix of the installed version. A minor release that adds a fix changes
   the output of `all` users; that is what `all` asks for ("the 2.0 output now"), and the
   changeset of every new fix says it. To keep the output stable across updates, list the names.
4. **Unknown names fail** with a typed error `OPTION_FIX_UNKNOWN` (ADR-011) that lists the known
   names. A typo must not give the old output silently.
5. **No fix changes anything else.** Without `fix`, the output is byte-identical to today's. Each
   fix changes only the cases it names; the compat harness checks both (an option set per fix and
   one for `all`).
6. **A fix that needs another option** (R9 needs `--array-length`, R13 needs `--root-types`) does
   nothing without it, and the CLI prints a notice, as for `--root-types-keep-casing` today.
7. **`redocly.yaml` per API replaces** the CLI list, as the boolean settings of an API win over
   CLI flags today. It does not merge.
8. **In 2.0 every fix is the default** and the old output is gone; there is no switch back to
   wrong types. `fix` stays accepted in 2.x with a deprecation notice per name, so 1.x configs
   keep working, and is removed in 3.0. A fix added in 2.x after that is again opt-in under this
   ADR until the next major.
9. **Docs:** `docs/cli.md` gets a `fix` section with a table (name, what changes, upstream
   issue, the release that added it); `docs/node.md`, the migration guide ("New options") and the
   skill's `references/generator.md` link to it. `--help` gets one line for `--fix`; it does not
   list the names.

## Alternatives

| Option | Pros | Cons |
| --- | --- | --- |
| One `fix` list (chosen) | `--help` grows by one line; one place to learn about fixes; `all` gives the corrected output in one word; 2.0 deprecates one option | Not a boolean like the other options; the list needs its own parsing and an error for unknown names |
| One boolean flag per fix (`--allof-required`, …) | Same shape as every other option; each is in `--help` | Six flags that mean "fix this bug"; most users want all and must find six; 2.0 deprecates six flags; a flag name reads like a feature, not a fix |
| One switch `--output-version 2` | One word, no names | Cannot pick one fix; the same "changes on update" effect as `all` without the choice; a version number for a 1.x output is confusing |
| Fixes on by default, `--legacy-*` to switch back | Correct types for new users | Changes valid output in a minor version, against the drop-in promise (plan §3) |
| No fixes until 2.0 | No new options | The fixes wait a major; beta users who hit them have no way out |

## Consequences

- The CLI parser gets one string option (`--fix`) next to the `$ref` limits; the Redocly API
  settings read one array. The first fix step (R6) adds the option, its error code, its docs and
  the harness option sets; later steps add a name and a docs row.
- Each fix step checks its name alone, with `all`, and with the flags it interacts with.
- 2.0 planning has one list to flip.

## Amendment (2026-11-08): the exported fix names before 1.0

The public API audit before 1.0 (finding P2-1) found four exported names where decision 1 promised
two: `OutputFix` was both a union and a `const` object with `SCREAMING_CASE` keys
(`OutputFix.ALLOF_REQUIRED`), next to the `OUTPUT_FIXES` list, the `OutputFixName` union, and
`ALL_OUTPUT_FIXES`, a string `"all"` whose name reads like a list of every fix. After 1.0 each name
and each of the 17 object keys stays for all of 1.x.

1. The entry exports what decision 1 names, plus the option's element type:
   - `OutputFix`: the string-literal union of the fix names (a type only);
   - `OUTPUT_FIXES`: the list of every fix of the installed version, in the order of the docs;
   - `OutputFixName`: `OutputFix | "all"`, the element type of the `fix` option.
2. The `OutputFix` object and `ALL_OUTPUT_FIXES` are no longer exported. The generator keeps an
   internal object (`FIX` in `src/domain/output-fixes.ts`) for its own code. They shipped only in
   rc versions, which are not a contract, so there is no alias; the changeset names them.
3. The 17 names were checked once more against decision 2 (kebab-case, the schema construct, no
   issue number). None is renamed. `ref-pointers` names the construct of ADR-026 (`$ref` pointers
   into schema keywords) and `read-write-refs` the `readOnly` / `writeOnly` flags that a `$ref`
   or an `allOf` member carries. Both read well next to the docs table, and a rename would break
   the configs of rc users for no gain in meaning. From 1.0 every name is frozen (ADR-034).

| Option | Pros | Cons |
| --- | --- | --- |
| Union, list and `OutputFixName` (chosen) | what decision 1 promised; the names users write are the strings they also write in `redocly.yaml` and on the CLI | no constant to import for `"all"` |
| Keep the object and the list | constants with autocomplete | 17 more stable key names; two ways to spell each fix; `OutputFix` is a value and a type |
| Rename `ALL_OUTPUT_FIXES` to `OUTPUT_FIX_ALL` | a constant for `"all"` | one more export for a one-word literal that the union already checks |

## Amendment (2026-11-08): which rc.4 output changes need a fix name

The review before rc.4 (`RC4_BUGS.md`) found six output bugs. Decision 5 keeps output that
compiles byte-identical without `fix`; it was written for type rules that give valid but too
wide types (the table above). We apply it to each finding with one test: **does the change touch
output that compiles and means what the document says?** If it does, it needs a fix name. If the
output did not compile, or compiled only because two declarations collided so that a type means
something the document does not say, the change is the default, as the other "Output fixes" of
the migration guide are.

| Finding | Before | Default or fix | Why |
| --- | --- | --- | --- |
| G9: an enum named `Record`, `Omit`, `Partial` | Did not compile (TS2315) | Default: `Record_2` | No working output changes |
| G7: an enum named `Blob` with `--binary-as-blob` | Compiled, but every `format: binary` field had the enum's type | Default: `Blob_2` | `--binary-as-blob` is new in openapi-typesafe, so no upstream output changes; the field type contradicted the document |
| G8: enums of two schemas with one name (`status`, `Status`) | Compiled, TypeScript merged them, each schema accepted the other's values | Default: `Status_2` | The type contradicted the document and depended on schema order; the generator never meant to merge them. Measured below |
| G8, G10: a schema enum or a root alias named `ApiPaths` with `--make-paths-enum` | Merged into the paths enum, or did not compile (TS2567) | Default: `ApiPaths_2` | As above |
| G15: a repeated `operationId` | Did not compile (TS2300) | Default: `dup2` | No working output changes |
| G16: keywords next to a 3.1 `$ref`; a parameter with `content` | Compiled, types too wide (`Base`, `string`) | Fix: `ref-siblings`, `parameter-content` | Valid output that code relies on, the case decision 5 is for |

How the names stay as they were where nothing collides:

1. An enum keeps its name unless another enum of a different schema location asked for it first,
   or the finished output needs it. Requests of one location (a property and an inline `allOf`
   item) still share one enum, as before.
2. Which global types the output refers to is known only at the end, and a reference to the
   global `Blob` cannot be told from one to an enum `Blob`. So an enum avoids every name the
   output may need (the globals of `global-type-references.ts`, the helper types, the
   `--read-write-markers` types, `ApiPaths`, the root names) while the document is transformed,
   and gets its own name back at the end where the output does not need it (`EnumNameClaims`,
   `withEnumsRenamed`). An enum named `Blob` without `--binary-as-blob` is still `Blob`.
3. The number is the one `--root-types` uses for its own conflicts (`Name_2`, `Name_3`, …), and
   root aliases give way to every other declaration, so all generated declarations follow one
   rule. A repeated `operationId` gets the number `--make-paths-enum` already gives its `ApiPaths`
   member (`listItems2`), so the two names match.

Measured on the 200-document compat corpus against the fork base, over eight option sets
(`default`, `enum`, `dedupe-enums`, `enum+dedupe-enums`, `enum+enum-values`, `make-paths-enum`,
`root-types`, `root-types+root-types-no-schema-prefix`): output that compiled changed in one
document, Apple App Store Connect, under `enum` and `enum+enum-values`. Its `Certificate.type`
(`"certificates"`) and the schema `CertificateType` (nine certificate kinds) merged into one enum
`CertificateType`, so a certificate resource accepted any certificate kind as its `type`. Now the
first is `CertificateType` and the second `CertificateType_2`. Every other changed case changed
output that did not compile. The harness counts a golden file whose enums merged, where ours keeps
them apart and compiles no worse, as a fix of invalid output (`golden-invalid`), so the release
gate still fails on any other change of compiling output.

The two new fixes follow decisions 1 to 7: `ref-siblings` needs no other option and changes only
OpenAPI 3.1 and 3.2 documents (3.0 says that keywords next to a `$ref` are ignored);
`parameter-content` (since renamed `parameter-header-content`, see below) applies to every
version. The compat harness has an option set for each.

| Option | Pros | Cons |
| --- | --- | --- |
| Default for collisions, fix names for type rules (chosen) | Output that did not compile, or whose types a name collision changed, is correct without a flag; valid output stays byte-identical | A schema whose enum was merged gets a new enum name |
| A fix name for G7 and G8 too | No output that compiled changes | The default output keeps types that contradict the document; with `--binary-as-blob`, an option of ours, there is no upstream output to keep |
| Rename every enum that has a global's name, used or not | One step, no renaming back | An enum named `Blob` without `--binary-as-blob` changes for no reason |
| G16 as a default | 3.1 output follows JSON Schema without a flag | Changes valid output of every 3.1 document with such siblings, against decision 5 |

## Amendment (2026-11-09): a document key is one pointer segment

The generator built its location pointers with the original `createRef`, which reads any part that
contains `#/` as a `$ref`. Document keys (paths, property names, media types, parameter names) went
in as parts, so a key like `#/%zz` threw `URIError`, and a key like `a#/b` named its node by the
text after the last `#/`: with `--enum` and `--enum-values` the property `a#/b` of `Rate` gave
`RateB`, two such keys could give the same name, and the values array lost its type lookup.

1. One rule builds every pointer, in the generator and in the loader: `appendPointer` and
   `childPointer` (`src/domain/openapi/json-pointer.ts`) escape each raw key with
   `escapePointerSegment` and never parse it. That escapes `~` and `/` (RFC 6901) and `%` and `#`
   (`%25`, `%23`): a URI fragment cannot hold either as written (RFC 6901 §6, RFC 3986), and
   reading a pointer back percent-decodes it and starts at the first `#/`. The exported
   `createRef` keeps the original parsing of its parts (ADR-034).
2. This is a bug fix, not an output fix under this ADR, as the `%` escape before it (upstream
   #2251): the old names came from a pointer that does not name the node. Without `--enum` or
   `--enum-values` the output does not change; with them it changes only for keys that contain
   `#/` or end in `#`, which upstream also misnamed. No flag keeps the old names.
3. The discriminator code, a port of the original `scanDiscriminators`, matched the pointers it
   builds with `$ref` and `mapping` texts as the document writes them. That held only while both
   sides escaped alike: Redocly writes a bundled `mapping` value percent-decoded (`.../a#b`,
   `.../50%`) and keeps the escapes of a `$ref` (`.../a%23b`), so with `#` escaped a schema named
   `a#b` lost its mapped value, and a `mapping` to `50%` threw URIError. These comparisons now use
   `canonicalRef`, which writes a local `$ref` or `mapping` text in the form `appendPointer`
   builds; a text that is no pointer (`.../50%`) is read as written. A value inferred from a `$ref`
   is still the name as the `$ref` writes it, as in the original. We checked names `a#b`, `#x`,
   `a b`, `a%41`, `50%` and `a#`, with `$ref`s written as is and percent-encoded, with no options,
   `--enum`, `--enum-values`, `--root-types` and `--fix all`: the output is the same as before
   except for `a#` (decision 2) and the `mapping` to `50%`, which threw before. Escaping `#` only
   before a separator, our first take, kept the text equal but was a second rule next to
   RFC 6901, and the check made a deep document walk quadratic.
4. The loader's messages (unsupported keys, malformed `$ref`s) name a key with `%` or `#` in the
   same escaped form, so each pointer they print reads back to its key.

## Amendment (2026-11-09): bundler copies of mapped schemas are removed

Redocly 1.x bundles every discriminator `mapping` value like an external `$ref` and stores its
target under the raw last segment of the pointer. A `mapping` to a local schema whose key needs an
escape (`a~b` written `.../a~0b`, `c/d` written `.../c~1d`) therefore added `a~0b` and `c~1d` to
`components.schemas` as copies, and the output declared each type twice. A `$ref` from another
file back into the root document to such a key (`./root.yaml#/components/schemas/a~0b`) is
bundled the same way and gave the same copy. openapi-typescript 7.13 does the same. Fixing it in Redocly is outside our control while ADR-005 pins Redocly 1.34, so the
loader repairs the bundled document, as it repairs the bundled `$ref`s (PB-14):

1. It records the keys of `components.schemas` before bundling (the bundle edits the document in
   place). A key the bundle added whose value is the very object of a key the document had is a
   copy: it is removed, and the `mapping` values and `$ref`s that name it point at the original.
   Object identity is exact: a schema loaded from another document, or two keys of the document
   that share one object through a YAML alias, stay.
2. By the test of the rc.4 amendment this is the default, not a fix name: the copies are keys the
   document does not have, and the types of the document's own schemas do not change. Code that
   used a copy (`components["schemas"]["a~0b"]`) uses the schema's own key instead; the major
   changeset and the migration guide list it.

Normalizing the `mapping` values before bundling does not help: any pointer to such a key has an
escape, and the bundler names the copy by the escaped segment.

## Amendment (2026-11-10): `parameter-content` covers headers and is renamed

A Header Object has the same `schema` or `content` choice as a Parameter Object (OpenAPI 3.1
§4.8.21). The original typed a header with `content` as a map of its media types
(`{ "application/json": { limit: number } }`), a type no header value has. That output compiles
and code may rely on it, so by decisions 5 and 6 the change needs a fix name, and the fix that
already types a parameter by its media type's schema is the one users would look for.

1. The fix types a header with `content` and no `schema` by the schema of its first media type,
   as it types a parameter. A header with no media type is `unknown`.
2. It is renamed `parameter-header-content`, so the name says what it changes (decision 2). It
   shipped in rc.4 only, and rc versions are not a contract, so there is no alias: the unknown-fix
   error lists the new name, and the changeset names the rename.

| Option | Pros | Cons |
| --- | --- | --- |
| Extend the fix and rename it (chosen) | One fix for the one OpenAPI rule; the name says both places | rc.4 configs with the old name fail until renamed |
| Extend it and keep `parameter-content` | No config changes | The name hides that headers change |
| A second fix `header-content` | Each name changes one place | Two names for one rule; `all` users see no difference |

## Amendment (2026-11-10): `default-input-locations`

With `--default-non-nullable` the original keeps a defaulted property optional where its location
holds the word `parameters`, `requestBody` or `requestBodies`, so the name of a path or a schema
decides it (`/system-parameters`, a property named `hyperparameters`). Reading the place from the
document's structure changes output that compiles in one direction only: such properties become
required. Under a component schema used as a request body, which no rule can tell from a response
schema, that makes a client send a field it could leave out (the openai document of the compat
corpus has one). By decisions 5 and 6 the change is the fix `default-input-locations`, not the
default.

| Option | Pros | Cons |
| --- | --- | --- |
| An opt-in fix (chosen) | Output of the default run stays the original's; the place rule is named and documented | The name of a path or schema still decides by default |
| The structural rule by default | Responses are typed the same whatever their path is named | Request-body components named `*parameters*` gain required fields on an update |
| Keep the words, document them only | No new name | No way to get the structural rule |

## Amendment (2026-11-10): default fixes of the hunt after rc.4

The test of the rc.4 amendment decides these too: output that compiles and means what the
document says keeps its form; output whose type contradicts the document changes by default.

| Finding | Before | Default or fix | Why |
| --- | --- | --- | --- |
| `--dedupe-enums` paired sorted values with names in document order | Compiled; `[desc, asc]` and `[asc, desc]`, both named `[Desc, Asc]`, shared one enum, so `asc` was `Desc = "desc"` | Default: two enums | The type contradicted the document. Enums the original kept apart stay apart: the key is the original key and each value's own name and description |
| A `mapping` by schema name in a document a `$ref` loads | Failed with "Can't resolve $ref" | Default: names that document's schema | No working output changes |
| A `mapping` inside `example`, `default`, `const`, `enum` or an `x-` value | Rewritten to a pointer, also in a `const` type | Default: data stays as written | The type rejected the value the document gives |

## Amendment (2026-11-12): tuple element enums and numbers next to component names

Two follow-ups of the enum names of the rc.4 amendment, both defaults by its test:

1. **Tuple elements wherever the tuple is.** The elements of a `prefixItems` tuple share the
   tuple's location, so with `--enum` their enums asked for one name and TypeScript merged the
   declarations: each element accepted the other elements' values. rc.8 numbered the elements
   (`Pair`, `Pair_2`) only where the tuple is a whole component schema, because it compared the
   element with the location's root schema. An element is now found by the schema that transforms
   it (`SchemaRequest.parent`), so a tuple in a property, an `items`, a union member, a parameter
   or a body is numbered the same way, with `--dedupe-enums` too. Only direct elements count: an
   enum in an element's `allOf`, and a property next to an inline `allOf` item, still share one
   enum. A `$ref` to an element (`…/prefixItems/1`) is typed with that element's enum.
2. **A number skips a component name.** Point 1 of the rc.4 amendment gives a name to the first
   location that asks for it and the next free number to a later one. A number could take the name
   of a component schema that comes later (`Pair_2` for a tuple element, before the component
   `Pair_2`), so the component's enum became `Pair_2_2`. A component's name comes from its schema
   name, so the names that component schemas give their enums are known before any schema is
   transformed (`componentEnumNames`), and a number skips them. Which location keeps an
   unnumbered name is unchanged: the first one that asks.

## Amendment (2026-11-13): enum names do not depend on traversal order

Point 2 of the amendment above kept numbers off component names only. A number could still take
the name a property asks for later: a tuple property `sort` (two enum elements) next to an enum
property `sort_2` of `Holder` gave `[HolderSort, HolderSort_2]`, and the `sort_2` enum, named
`HolderSort_2` in rc.8, became `HolderSort_2_2`. Element numbers also followed the order the
generator met the elements: a path parameter `$ref` to `Tup/prefixItems/1`, met before the
component, gave `[Tup_2, Tup]`. An unrelated `$ref` changed public enum names. Both are defaults
by the test of the rc.4 amendment: the output contradicted the name the document gives a
location, and changed with the order of the document.

The rule: **first collect every name each location asks for, then number.**

1. While the document is transformed, each owner gets a name as before (`EnumNameClaims.nameFor`),
   and the claims record the name asked for, the order of asking, and a tuple element's position
   (`EnumDeclarationRequest.tupleIndex`; elements of the same values share one owner, at the
   lowest position).
2. At the end, when every request is known, `finalEnumNames` decides the names, and
   `withEnumsRenamed` renames the output, the step that already gave back the names the output
   turned out not to need:
   - The first owner of a name keeps it; a name the output may need goes to a number first and
     comes back where the finished output does not need it, as before.
   - The elements of a tuple rank together, where the first of them asked, and among themselves by
     position, so the first element keeps the tuple's name and the later ones are numbered in
     position order.
   - Every later owner gets the next free number, which skips every name any location asked for,
     the component enum names and the names the output may need.
3. A number of one name can never be a number of another (`A_2` is no `A_2_<n>`), and every name
   asked for is skipped, so the order of names does not change any number.

Output where no number met a name asked for later, and where tuples are met in position order
(every document before a `$ref` to a later element), keeps every name: the final names equal the
ones the run gave. The per-object functions (`transformSchemaObject` and the others) have no end
of document, so they keep the names given as they go.

## Amendment (2026-11-13): the same rule with `--dedupe-enums` and for `--enum-values`

The amendment above left two paths that still named by traversal order:

1. **`--dedupe-enums`.** An enum of the same members as one declared already took the stored
   name before its owner's claim saw the request, so the claim kept the position of the element
   met first. A tuple `[a], [b], [a]` with a `$ref` to `prefixItems/2` met first gave
   `[Tup_2, Tup, Tup_2]`, `Tup` holding `b`. Now a request of the owner that declared the enum
   still reports its position to that claim; a request of another owner (another schema with the
   same members) does not, since its position is in another tuple.
2. **`--enum-values` arrays.** The arrays of one name (the elements of a tuple, typed at the
   tuple's location; `Discount/type` and `discount/type`) were numbered as they came, so the same
   `$ref` swapped `tupValues` and `tupValues_2`. The arrays now get the same two steps
   (`EnumValuesNames`): a name as they come, then the final names once every array is known, with
   the elements of a tuple ranked together by position (`inNamingOrder`). Every array name ends
   with `Values`, so a number of one name is never another name asked for, and the other arrays
   keep their order of arrival, as before.

Both are defaults by the test of the rc.4 amendment. Output where the elements are met in position
order keeps every name; a generator fuzz of shuffled documents names the same enums and arrays in
every order (0 of 300 documents differ, against 21 with `--dedupe-enums` and 134 with
`--enum-values` before).

## Amendment (2026-11-14): owners rank by their place in the walk of the document

The two amendments above ranked the claims of one name by when each owner first asked, and the
elements of a tuple together "where the first of them asked". The claims did not record which
tuple an element belongs to, so all tuple elements of one name ranked as one tuple:

- Two tuples that ask for one name (a tuple property `Order.sort` and a tuple schema `OrderSort`,
  both `OrderSort`; schemas `Tup`, `tup`, `TUP`) were numbered together by position:
  `OrderSort = name, _2 = id, _3 = asc, _4 = up`. A query `$ref` to `OrderSort/prefixItems/1`,
  typed before the components, moved the rank and swapped `asc` and `up`. With `--enum-values`
  rc.10 numbered by arrival (`_2 = asc, _3 = id`); rc.11 interleaved them, so that output changed
  from rc.10 without any `$ref`.
- With `--dedupe-enums --fix dedupe-enum-names`, `Sort: [a]` and `Pair: [b], [a]` share `[a]` as
  `Pair`. Its claim ranked at the position of the request that declared it (`Sort`'s 0), so `Pair`
  was `[Pair_2, Pair]`; a `$ref` to `Pair/prefixItems/1`, met first, declared it from `Pair` and
  gave `[Pair, Pair_2]`. The order of `Sort` and `Pair` in the document decided the name of
  `Pair`'s elements.
- The generator fuzz of colliding names (`Tup`, `tup`, `TUP` and their holders, 300 documents)
  gave other names when its `$ref`s were removed in 27 documents with `--enum` and 35 with
  `--dedupe-enums`.

The rule: **an owner ranks by its place in the generator's walk of the document.**

1. The walk meets every location of the document in the order the output is written: the roots
   in their fixed order (`paths`, `webhooks`, `components`, `$defs`), then the document's keys in
   the document's order (sorted with `--alphabetize`). A request records the location the walk
   types it at (`walkedAt`; a tuple element's is its tuple's location) and its position in a
   tuple. A schema typed for a `$ref` into it (`SchemaRequest.isThroughRef`: the
   ADR-026 pointer types, and everything nested in such a target) and a request that only refers
   to an enum (`isOwnerReference`, `discriminator-values`) have no place: the walk meets that
   location elsewhere.
2. `WalkRanks` ranks a place by when the walk first met its location, then by position. A claim
   keeps the earliest place of its requests. The claims of a name get names in rank order
   (`inNamingOrder`): the first owner in the document keeps the name, the elements of a tuple are
   numbered together and in position order, and the next tuple of that name follows. An owner that
   only `$ref`s typed (a location the walk does not visit) comes after every ranked one, in the
   order it asked.
3. With `--dedupe-enums`, a request gives the shared enum's claim its place only where its own
   location gives that name; a request that shares the enum under another schema's name has no
   place among the owners of this one. Any request of that name counts, whichever schema declared
   the enum first.

The run still gives names as it goes and `finalNames` renames at the end, so a document where no
claim changes rank keeps every name. Names that change from rc.10, and why each depended on order:

- `--enum` (and `--dedupe-enums` without the fix), where two tuples ask for one enum name: the
  elements after the first tuple's are numbered tuple by tuple (`OrderSort_2 = asc`,
  `OrderSort_3 = id`), where rc.10 interleaved them by position across tuples, a ranking any
  `$ref` to an element changed. The first tuple's first element keeps the unnumbered name.
- `--enum-values` in the same documents: the rc.10 names come back (rc.11 had interleaved them).
- `--dedupe-enums --fix dedupe-enum-names`, where tuples share an enum under the name of a tuple
  that did not declare it: it is numbered at its position in that tuple (`Pair: [Pair, Pair_2]`);
  rc.10 numbered it by the tuple met first.
- An owner whose first request came through a `$ref` or an owner reference, next to another owner
  of its name: it now ranks where the walk meets it.

Measured: the colliding-names fuzz (300 documents, six option sets) gives the same names with and
without its `$ref`s, and when the `$ref` schemas, paths and webhooks are shuffled while the owners
keep their order (0 documents differ in every set); without colliding names, a full shuffle of
the components changes no name either (18 documents with `--dedupe-enums` before). With colliding
names, a full shuffle changes names by design: the owner first in the document keeps the name (G8).
The 1806 documents of the compat corpus give the same output over ten option sets (`--enum`,
`--enum-values`, `--dedupe-enums` with and without `dedupe-enum-names`, `--alphabetize`,
`--root-types`, `ref-pointers`, `all`, the defaults): none has two tuples of one name.

## Amendment (2026-11-15): enums at a shared location, and ranks without `$ref`s

The 2026-11-12 amendment numbered the enums of `prefixItems` elements, which are typed at their
tuple's location. Everything inside such an element is typed at the tuple's location too, and so
are the `items` of an array and the record values of an object (`additionalProperties`,
`patternProperties`, `unevaluatedProperties`). The rule was keyed on the element itself
(`tupleIndex`), so the properties of these schemas still merged:

- `Shape: [{ kind: [point] }, { kind: [line] }]` declared `ShapeKind` twice; TypeScript merged
  the declarations, so both elements accepted `point` and `line`. The same for `Settings` with an
  own `mode: [auto, manual]` and record values with `mode: [on, off]`. The output compiled, so
  the error was silent (also in the compat corpus: `sendgrid.com` merged a `bounce_type` of
  `bounced | blocked | expired` with one of `soft | hard`).
- Tuple elements inside a nested tuple or an `allOf` of tuples ranked by position alone, so two
  elements at one location and position tied, and a `$ref` met first decided their names.
- With `--fix dedupe-enum-names`, a `$ref` into a schema the walk does not type (a `$defs` entry
  of an enum schema) was a name candidate, so adding such a `$ref` renamed a shared enum.

The rules:

1. A schema typed at its holder's location next to other schemas is at a shared location
   (`SchemaRequest.isAtSharedLocation`): tuple elements, `items`, record values and everything
   in them. An `allOf` item is not (it is intersected with its parent), nor are the own keywords
   of a discriminated union typed at the union's location, and a `$ref` target typed through a
   pointer is at a shared location only where its pointer goes through one
   (`GeneratedLocation.isShared`).
2. An enum at a shared location is owned by its location and its set of values (`EnumOwners`).
   Enums of the same values there share one enum, and they share the enum of the location's own
   schema when that enum has exactly their values. An object types its own properties before its
   record values, so that enum is complete when they ask. An enum at a shared location with other
   values is numbered as another owner.
3. Two places of one location and position rank by the order of the walk's requests (the third
   part of `WalkRank`), so the names follow the document and no `$ref` changes them.
4. `dedupe-enum-names` reads its candidates only from requests the walk makes (`walkedAt`).

Changes from rc.12: in the cases above, an enum with other values than its neighbours at the
shared location now gets a number (`ShapeKind_2`, `SettingsMode_2`) and the property's type
changes to it. Names that a `$ref` decided in the tied cases now follow the document. Correct
output does not change: an enum whose values equal its neighbours' keeps its name and
declaration.

Measured: the colliding-names fuzz (150 + 300 + 300 documents) gives no type error that rc.12
does not give, and no name change but the ones above and the order-dependent `--dedupe-enums`
names (G8); with its `$ref`s removed it gives the same names (rc.12 differed in 4 to 16
documents per set). The compat corpus (1806 documents; the defaults, `--enum`, `--enum-values`,
`--dedupe-enums` with and without the fix, `--alphabetize --root-types`, `ref-pointers`, `all`,
`--immutable`) changes only the merged `bounce_type` above (with `--enum`, `all`,
`--dedupe-enums` and `--alphabetize`) and, with `dedupe-enum-names`, one document whose shared
enums took the names of `definitions` entries only `$ref`s typed (`codat.io_accounting`).

## Amendment (2026-11-15): owners joined at the end, ties by values

Rule 2 of the amendment above assumed that an object types its own properties before its record
values. An inline `allOf` item is typed after them, so the decision depended on the typing order:

- `Settings: { allOf: [{ mode: [fast, slow] }], additionalProperties: { mode: [fast, slow] } }`
  gave `SettingsMode` (the record value) and `SettingsMode_2` (the own property) with the same
  members. rc.12 gave one enum, so code that compiled with rc.12 failed (TS2322). A regression.
- An own `mode: [a]`, a record value `mode: [a]` and an `allOf` item `mode: [a, b]`: the record
  value shared the own enum while it held `{a}`, then the `allOf` item added `b`, so the record
  value accepted `b` (rc.12 too).
- With `dedupe-enum-names`, two enums of other values whose best names are the same (`Pet` and
  `Pet-` both give `PetState`, or two `patternProperties` of one object) both asked for that
  name; the run numbered them in document order, so swapping the schemas swapped the names,
  against the documented rule.

The rules:

1. During the run an enum at a shared location has the owner of its location and values, never
   the own location's (`EnumOwners.ownerOf`), whatever was typed before. At the end
   (`EnumOwners.mergedOwners`) such an owner joins the location's own owner when the own enum's
   values, collected from every own request whose enum the run declares, are exactly its values.
   The joined claims are one enum (`EnumNameClaims.finalNames`): named where the walk met either
   first, and its declarations merge (`withEnumDeclarationsMerged`, repeated members dropped).
   Other values stay apart, never merged.
2. `dedupe-enum-names` resolves a tie in key order (the order of the values): the later key takes
   its next free name, or else the next number of its best name that no schema gives as its own
   (`PetState_2`), so the run never numbers two keys of one name by document order.

Changes from rc.13: the first case gets one `SettingsMode` again (rc.12's output); the second
gives the record value `SettingsMode_2 { a }`; with `dedupe-enum-names` the tie names follow the
values in both orders (behind the fix, so the names may change).

## Amendment (2026-11-15): one declaration per owner, requests narrowed to their values

The requests of one owner share one enum (rule 1 above), but the footer wrote a declaration for
each value set, with the members an earlier one had left out. TypeScript merges declarations of
one name, so every request accepted the values of all of them: `T` with an own `mode: [a]` and an
inline `allOf` item `mode: [a, b]` gave `enum TMode { a }` and `enum TMode { b }`, and the own
`mode` accepted `TMode.b`. The output compiled, so the error was silent (fixed by default).

The rules:

1. One enum name has one declaration (`withEnumDeclarationsMerged`): the first, with the members
   of every later declaration of the name appended in the order they were asked for. Members keep
   their names and numbering as before (`withoutDeclaredMembers`). This covers the requests of one
   owner and two owners joined at the end. No output declares an enum name twice.
2. Each `--enum` reference carries the values its schema lists (`IrReferenceType.enumValues`, set
   by the generator, gone from the output). The run's end (`withEnumReferencesNarrowed`) types a
   reference whose values are fewer than its enum's by the union of their members (`TMode.a`,
   `TMode.a | TMode.c`; the first member of a value names it, a quoted one is read by index), and
   one with every value by the enum. The intersection with the `allOf` item stays satisfiable
   (`TMode.a & TMode` is `TMode.a`); two requests without a common value intersect to `never`,
   which is what the schema says. Values are known only at the end, so no order of typing
   decides a type, and the narrowing reads the finished declarations, not run state.
3. The values ride on the reference, so a callback that hands the reference back (in a union, or
   spread) keeps the narrowing, and one that writes the reference's name as type text gets the
   whole enum, which compiles. The deprecated TypeScript-node callbacks convert the type to a
   compiler node and back, which drops the values: those references stay the whole enum (rc.13's
   type). A name placeholder resolved at the end was rejected: callbacks see it, and a callback
   result with an unknown name fails (`CALLBACK_RESULT_UNREADABLE`) or does not compile.
4. `--enum-values` writes no arrays for TypeScript enums, `--dedupe-enums` shares an enum only
   between requests of the same values, and `dedupe-enum-names` names those value sets, so all
   three agree with one declaration; a request that shares another owner's enum is narrowed by
   its own values the same way (`U: { mode: [a] }` sharing `TMode` gets `TMode.a`).
5. Outside a run (the exported legacy transformers) there is no end: the references stay the
   whole enum and the declarations are written as before.

Changes from rc.13, only where one owner's requests list other values: one declaration instead
of several, and the requests of fewer values typed by their members. Code that used a member a
request does not list for that request no longer compiles; that is the fix.

Measured: the compat corpus (1806 documents) declares no enum name twice, before or after, in
nine option sets (the defaults, `--enum`, `--enum --enum-values`, `--dedupe-enums` with and
without `dedupe-enum-names`, `discriminator-values`, `--alphabetize --root-types`, `all`,
`--enum-values` alone): rc.13 dropped a later declaration whose members were all declared already,
so its request silently got the whole enum. Output changes in 8 documents (the GitHub
descriptions) with `--enum`, `--enum-values`, `discriminator-values`, `--alphabetize` and `all`,
and only by narrowing: a webhook's `allOf` item that lists fewer `state` values than its
`discussion` / `alert` gets their members (`…DiscussionState.open | …converting |
…transferring`, not the enum with `locked`; 5 references per document, 1 in `github.ae`). The
defaults, `--dedupe-enums` and `--enum-values` alone do not change; the changed output compiles.

## Amendment (2026-11-16): one owner for everything TypeScript intersects

The owners above joined a property and an inline `allOf` item of one schema, but not what is
inside them, and `--dedupe-enums` shared enums per request before the owners were known:

- `T: { mode: [a], allOf: [{ mode: [a, b] }] }` next to a schema `U: { mode: [a] }` gave, with
  `--enum --dedupe-enums` (rc.13 and upstream too) and with `dedupe-enum-names` or `all`,
  `{ mode?: TMode_2 } & { mode?: TMode }`: the request `[a]` shared `U`'s enum, the request
  `[a, b]` got another, and the intersection was `never`. With a discriminator, the union and its
  members were `never` too. The output compiled, so the error was silent.
- The items, record values, tuple elements and nested properties of a property and of an inline
  `allOf` item got two enums (`TList.a[] & TList_2[]`, `TRec & TRec_2`): each was a shared
  location of its own.

The rules:

1. A schema typed at its holder's location next to other schemas has a slot
   (`SchemaRequest.sharedSlot`): the steps from the location's schema into it (`["items"]`,
   `["prefixItems", 1]`, `["additionalProperties"]`, `["patternProperties", "^x"]`,
   `["unevaluatedProperties"]`), with the holder's slot and path. A property and an inline
   `allOf` item of one schema are typed at one location with the same slots, so their parts meet
   in one slot; the own keywords of a discriminated union start again at their own place. A
   pointer into a shared location has a slot of its own (`["$ref", ref]`).
2. Requests of one slot share one owner whatever their values (they are intersected); requests of
   the same values at a location share one owner whatever their slot (as before). Both rules join
   groups (`EnumOwners`, a union-find; the group that asked first keeps its key), and a group
   still joins the location's own enum when the values are exactly its values. The owner of a
   request is known only at the end of the run.
3. `--dedupe-enums` shares enums at the end of the run, between owners, by the whole members of
   each owner (`enumGrouping`): never one request of an owner with another schema. The first
   pass that recorded the names before the run is gone; the naming rules (the first schema that
   declares the values, `dedupe-enum-names`' best name) read the requests of each shared enum at
   the end (`SharedEnumNames`). A request that only refers to an owner's enum
   (`isOwnerReference`: a `discriminator-values` member's value, an inherited enum narrowed by an
   `allOf` item) declares nothing and names no shared enum.
4. The end of the run merges the declarations of each enum, renames them to their final names,
   and only then narrows each reference to its values (`withWholeEnums` after the rename), so a
   narrowed reference names the final enum.

Changes from rc.14, only with `--enum`: the cases above get one enum (`TMode.a & TMode`,
`TList.a[] & TList[]`), so their types are satisfiable again. With `--dedupe-enums`, a schema
that lists the values of only one request of another owner gets its own enum (`U: UMode`, not
`TMode.a`), and two owners of the same whole values share one enum named by the same rule as
before.

Measured: a property test (random schemas of own properties, inline `allOf` items, items, record
values, pattern properties, tuples, nested properties, `$ref` bases, members and `null`, under
`--enum`, `--enum-values`, `--dedupe-enums`, `dedupe-enum-names` and `all`; 2000 cases) finds no
`never` where both sides list a value, no admitted value the schema forbids, and no enum name
declared twice. The compat corpus (1820 documents, against rc.14): the defaults and `all` do not
change. With `--dedupe-enums` (also with `dedupe-enum-names` and `all`) the 8 GitHub descriptions
change: a webhook's `allOf` item `state` that shared another schema's enum
(`{ state: DiscussionState } & { state: WebhookDiscussionCreatedDiscussionState }`, `never`) now
gets its owner's members (`DiscussionState.open | …`); with `all`, openai.com's members
`FunctionToolCall` and `FunctionToolCallOutput` get one enum for their `type`. With `--enum`,
sendgrid.com's `events` items intersect `bounce_type` of `bounced | blocked | expired` with one of
`soft | hard`: one enum and both narrowed (`never` as the document says, as without `--enum`).
Every changed output compiles as before. Speed on the Microsoft Graph descriptions is unchanged
(within the noise of two runs), and `dedupe-enum-names` no longer types the document twice.

## Amendment (2026-11-16): an inherited enum narrowed by an `allOf` item

`Cat: allOf: [{ $ref: Pet }, { properties: { mode: { enum: [a] } } }]` with `Pet.mode: [a, b, c]`
is a common way to narrow an inherited enum. With `--enum` it gave `Pet & { mode?: CatMode }`:
two TypeScript enums intersect to `never`, so `Cat` had no value for `mode` (also rc.13 and
upstream). The output compiled, so the error was silent; it is fixed by default under `--enum`.

The rules:

1. The own keywords and the inline items of an `allOf` get the schemas of its `$ref` items as
   bases (`SchemaRequest.baseSchemas`), but for the keys the item's type omits (a
   discriminator's property and the other owners' properties, `Omit<Pet, "kind">`); the own
   keywords of a discriminated union that a member inherits are no base. Each step into
   `properties`, `items`, `prefixItems`, `additionalProperties`, `patternProperties`,
   `unevaluatedItems`, `contains` and `unevaluatedProperties` steps into the base's schema at the
   same place, every `$ref` on the way followed (`baseSchemasAt`). The variants of an `anyOf` /
   `oneOf` and the types of a `type` list keep the bases (a base intersects each of them); a
   `$ref` property, a `$ref` target and `$defs` start without bases, and a base whose property
   comes from its own `allOf` is not read (no change there).
2. An `--enum` enum with a base whose schema at that place is a TypeScript enum is typed by the
   base's enum (declared where the generator types the base, so it is the base's own enum) with
   the values both list, narrowed at the end of the run like any other reference (`PetMode.a`).
   Its own enum (`CatMode`) is still declared, so code that imports it keeps compiling; the type
   no longer uses it.
3. Values the base's enum does not list can never be valid: the type lists the common values,
   and the warning `ENUM_VALUES_NOT_INHERITED` names the others once per place and base. With no
   common value the own enum stays, the type is `never` as the document says, and the warning
   says so.
4. Without `--enum` the types are unions of literals, which intersect correctly; nothing changes.
5. The request for the base's enum only refers to it (`isOwnerReference`): with `--dedupe-enums`
   it does not name the enum the base shares with other schemas, which keeps the name of the
   first schema that declares the values, as upstream. A `Cat` before `Kind: [a, b]` and
   `Pet.mode: [a, b]` gives `Kind.a`, not `PetMode.a` with `Kind` renamed to `PetMode`.

Changes from rc.14, only with `--enum`: in the case above the type is satisfiable
(`PetMode.a`, not `CatMode`), and a document that adds values to an inherited enum warns.

Measured: the compat corpus with `--enum` and `--enum --enum-values` changes 9 documents
(influxdata.com, ix-api.net, just-eat.co.uk, microcks.local, motaword.com, two nexmo.com,
sendgrid.com, cloudflare.com), each by narrowing: a member such as `HTTPNotificationEndpoint`
that lists its `type` of its base's enum gets `NotificationEndpointType.http` instead of an enum
of its own, which made the member `never`. The changed outputs compile as before (cloudflare.com
keeps its 4 errors of rc.14). Two `$ref` items whose schemas have other TypeScript enums at one
place still intersect to `never` (rc.14 too): that is a conflict between the bases, not one the
inline item can narrow.

The golden output of these documents compiles, so the compat harness counted them as changed
types. It counts a golden file as a fix of invalid output (`golden-invalid`) when ours differs only
by this fix and compiles no worse (`isIntersectedEnumUnified`): each changed line is a property in
an object literal opened by ` & {` whose own enum is replaced by another golden enum, its member or
a union of its members, all values of the own enum; enum declarations may only be dropped (an own
enum nothing references any more) or reordered. So the release gate still fails on any other
change of compiling output.

## Amendment (2026-11-17): values an `allOf` meets in two forms, and bases read through wrappers

The amendment above left `never` where an `allOf` meets one value in two forms, and where it did
not find the base's enum. All of these compile, so they are silent; they are fixed by default
under `--enum`, as the rule of this ADR says for output that is silently wrong:

- A TypeScript enum member is no literal: `PetMode & "a"` and `"a" & PetMode` are `never`. A
  `const` (`mode: { const: a }`) or an enum `--enum` keeps as a union of literals (one that lists
  `null` without `nullable-enums`, one without `x-enum-*` names under `--conditional-enums`) next
  to a base's enum, and an enum next to a base's literals, were `never`.
- A base's enum behind a one-item `allOf: [{ $ref }]` (with a `description`), inside `oneOf` /
  `anyOf` variants (`[$ref, { type: "null" }]`, an enum or an integer), in the base's own `allOf`
  items, or one more `allOf` level up (`Kitten` of `Cat` of `Pet`) was not read.
- The inline parts of one `allOf` (the own keywords and each inline item) intersect too. A
  member's own discriminator value (`kind: { const: cat }`) next to the property the scan adds
  (`kind: CatKind`) was `{ kind?: "cat" } & { kind: CatKind }`, which is `never`.

The rules, replacing rule 2 above and extending rule 1:

1. A value is typed in the form the other schema admits it in (`baseValuesType`): by the members
   of a base's enum where the base lists it as an enum member (`PetMode.a`), as a literal where
   the base lists it as one, and in its own form where the base admits it so (a variant
   `{ type: string }`, an object, a schema without `type`, an open enum for a string literal).
   `null` stays a literal. A literal next to a base without an enum keeps its form: literals
   intersect as they should. The own enum is still declared.
2. The bases are read through `allOf` chains and wrappers (`expandedBases`): each `$ref` once, so
   a cycle ends; the `$ref` items first, since a middle base is typed by the farthest enum. A
   discriminator property that an `allOf` omits stays omitted at every level.
3. The own keywords and the inline items of an `allOf` are bases of each other
   (`inlineParts`), at the same location and slot. A literal takes the enum of any other part.
   Of two enums, only the earlier part's (the own keywords, then the items in order) takes the
   later one's members, so the two never take each other's; enums of one place are one owner
   already (amendment of 2026-11-16) and keep their type. No warning comes from an inline part:
   the document narrows its own place.
4. The run's end joins the requests of one enum in a union (`(Mode.a | Mode.b) | Mode.c` reads
   `Mode`), so a place typed by enums the run joins into one reads as before.
5. `ENUM_VALUES_NOT_INHERITED` also names a `const` or literal the base's enum does not list,
   and an enum value a base's literals do not list.

Left as they were (no `never` there that the place can fix, or a known limit): an enum whose
base admits any value of its type (`anyOf: [enum, { type: string }]`), and a property that is a
`$ref`, which is typed once at its target for every place that uses it.

With `--fix discriminator-values` (opt-in, so a change of correct output is allowed there): a
member that declares exactly its value in its own keywords or an inline `allOf` item gets no
added property also where the declaration is not required, and the declaration becomes required
(`{ kind?: "cat" } & { kind: "cat" }` becomes `{ kind: "cat" }`). With `--enum` each declaration
is typed by the owner's enum member, as an added property is; the member's own enum stays
declared.

Changes from rc.15, only with `--enum` by default: the cases above are satisfiable. Measured on
the compat corpus (rc.15 against this build, 1,820 documents, 11 option sets):

- Default and `--fix all` without `--enum`: unchanged, except the opt-in fix below.
- `--enum` (also with `--dedupe-enums`, `--enum-values`, `nullable-enums`, `discriminator-values`):
  12 documents change. The 10 github.com descriptions type a workflow job's or run's
  `conclusion`, a nullable enum kept as literals before an intersected part with the enum, by
  that enum (`Conclusion | null`); before, `conclusion` was `never`. nexmo.com messages-olympus
  types `message_type` of two variants by the enum their base declares in a wrapper. rebilly.com
  types the `documentType` the discriminator scan adds to four KYC documents by the members of
  the base's `KycDocumentTypes`. Enum declarations move where the enum is now first declared
  earlier.
- `discriminator-values` (with `--fix all` too): ably.net, apple.com sirikit, cloudflare.com,
  doqs.dev, json2video.com and openai.com drop the added property of members that declare their
  value without requiring it (the description suffix the added property had goes with it, and
  the member's own `default` shows). With `--enum`, ix-api.net and openai.com type a few
  discriminator properties by a one-member enum instead of its member, or the other way round:
  the same type.

Each of the 95 changed outputs has as many TypeScript errors as before (none; cloudflare.com
keeps its 4).

The compat harness counts the `--enum` changes as fixes of invalid golden output
(`isIntersectedEnumUnified`), now also where a property of literals is replaced by golden enums,
their members and literals that admit only the golden literals (`isLiteralUnionUnified`), where
the line sits before ` } & ` as well as after ` & {`, and where the footer has other lines (a
`WithRequired` helper) that are the same in both texts. Every other change of compiling output
still fails the gate.

Speed (median of three runs, one document at a time, rc.15 against this build): api.github.com
934 → 920 ms by default and 1,007 → 1,009 ms with `--enum`; Microsoft Graph 4,195 → 4,080 ms and
4,448 → 4,813 ms (+8%); Stripe 348 → 349 ms and 401 → 426 ms (+6%). The cost is looking up the
bases' values for each enum and `const` at a place of an `allOf`, which only `--enum` does.

## Amendment (2026-11-23): a base's members only where the base is printed as its enum

The amendment above read the bases from the document as it is written, not as the run prints
them, and lost some cases on the way. All of these compile, so they are silent; they are fixed by
default (`--enum`) or under the opt-in fix they belong to, as the rule of this ADR says:

- A value was typed by a base's enum members where the base is not printed as that enum: a Node API
  callback (`transform`, `postTransform`, `transformProperty`) replaced the base, its property or
  its enum schema with other types, or `--exclude-deprecated` dropped the base's property (also a
  property that is a `$ref` to a deprecated schema, or a deprecated `$ref` property itself).
  `Cat.mode` became `PetMode.a` next to a printed `"a" | "b" | "c"`, which is `never`. rc.15 typed
  these as literals.
- A schema with both an `allOf` and an `enum` or `const` is printed by its values (the value rules
  ignore `allOf`, as upstream does), but the reader followed its `allOf`: a `const` next to
  `{ allOf: [$ref: Mode], enum: [a, b] }` became `Mode.a` next to the printed `CatMode`.
- With `discriminator-values`, a member whose discriminator property also allows `null` was typed
  `CatKind | null` next to the owner's `PetType.cat`.
- With `discriminator-values`, a member that also allows `null` (`nullable: true`, `null` in a
  `type` list or the `enum`) counted as declaring exactly its value, so it lost the added property
  and its type admitted `null` (rc.15 kept the property).
- With `discriminator-values`, a member of two owners took the values of the first owner whose
  values it declares only: the other owner's value was dropped (rc.15 joined both).
- `ENUM_VALUES_NOT_INHERITED` never named `null`, though no value of the place can be `null` where
  the base does not admit it. Reading `null` must match the printer: a base under an OpenAPI 3.0
  `nullable: true` next to an `allOf`, `oneOf` or `anyOf` prints `| null`, so it admits `null`.
- A callback that wraps the base (`Readonly<Pet>`) or adds `| null` to it does not change the
  base's enum; reading such a wrap as a replacement gave literals next to the enum, `never`.
- Reading the bases followed every path through an `allOf` diamond or a dense cycle: time
  exponential in the depth, also without `--enum`, where no base changes a type.
- After a callback, the settlement found the other parts of a choice by its location path, which
  leaves out `additionalProperties`, `patternProperties`, `unevaluatedProperties` and `items`: a
  choice in a record value read the record's sibling property of the same key, or nothing, and
  nothing read gave literals next to a base that prints the enum, `never` (rc.16 kept the
  members there).
- A `oneOf` (or an `anyOf` under `anyof-properties`) next to own keywords intersects its variants
  with them, but only `allOf` items were read as bases: `{ oneOf: [$ref: Pet], properties: { mode:
  { const: c } } }` printed `{ mode?: "c" } & Pet`, `never` (rc.15 and rc.16 too).

The rules, extending the amendment above:

1. One place decides how a schema that lists values is printed (`value-schemas.ts`); the printer
   and the base reader both ask it. The reader reads a node as the printer prints it: no `allOf`
   of a value-typed node, a `$ref` that `ref-siblings` shapes as an `allOf` item, and a property
   `--exclude-deprecated` drops is no part of the base.
2. A base's enum member is chosen while the walk meets the place, but a callback may change how the
   base prints later in the walk, also by wrapping it (`Readonly<Pet>`) or by adding `| null`. So
   the reference is noted as a choice with the values as literals (`BaseEnumChoices`: an own
   property of the reference node under a symbol key the module does not export, so no public IR
   type names it, the printer and the IR comparisons never see it, the published declarations equal
   rc.16's, and a callback that hands back a copy of the node, `{ ...type }`, keeps it; a weak map
   keyed by the node lost it there), and at the end of the pass, only where some callback returned
   another type (`ReplacedTypes`), every choice is settled against the final printed types
   (`base-enum-choices.ts`). The final declarations are walked once (`choice-places.ts`); at each
   intersection above a choice, the other parts are read at the real steps from that intersection
   down to the choice: a property by name, an index signature's value (a record), an array element,
   a tuple element by index (a rest element by its element), with `readonly` and generic type
   arguments passed through. Each variant of a union is read on its own and the variants are joined
   as a union (the members stay where any variant prints the enum: the decision already gave each
   other variant its own form), the parts of an intersection as an intersection. A part written as a
   place (`components["schemas"]["Pet"]`, `Pet["mode"]`, `X[string]`, `X[number]`, and a generic
   type of a place such as `NonNullable<X>["k"]`, as a `$ref` into `items` or `$defs` prints) is
   stepped into from its declaration. Not a location path decides, since a path leaves out the steps
   into records and arrays, and cannot tell a wrapper from a replacement. Where the parts hold the
   enum the member stays, where they hold literals only the literals are used, and where the read
   cannot tell (raw text that names other types, a declaration it cannot find) or finds nothing at
   all where the base must be, both are kept (`PetMode.a | "a"`): an enum member and its literal
   intersect to `never`, and the union is right against either form. A result that is the same type
   (an IR copy, or the TypeScript node the callback was given, read back) replaces nothing and keeps
   the node with its note. A copy that loses the note (`structuredClone`, JSON, a new TypeScript
   node of a legacy callback, each also inside a new union) still names the chosen enum, so a
   reference to an enum some choice of the pass chose is read by that name, not by node identity:
   it takes literals where the parts it meets hold no enum, both forms where they cannot be told,
   and keeps its members otherwise, which leaves the enum's own references (a property typed by the
   enum, met by nothing) as they are. Its values are those it still lists, or the values of every
   choice of that enum where the copy lost them too. A settled choice that keeps its members is a
   plain reference again, without the note.
3. A value is typed in the form the other part really has, the owner override included: a member's
   discriminator value takes the owner's enum member (`PetType.cat`) where the owner's enum is the
   one the property prints. `null` is named in the warning where the base does not admit it (a
   `{ type: "null" }` variant, a nullable enum with `nullable-enums`, an OpenAPI 3.0
   `nullable: true` next to an `allOf` / `oneOf` / `anyOf`, read by the printer's own
   `isCompositionNullable`, all admit it), but it stays in the type, as rc.16 printed it
   (`PetMode.a | null`): TypeScript intersects it away, so the type is the same, and the printed
   output does not change for a warning.
4. The bases are read only under `--enum` (only a TypeScript enum intersects with its own members
   only), each schema once per place: a shared `visited` set per expansion, and the resolved nodes,
   discriminator omissions, the expanded base lists, the steps into a property and the decisions
   memoized per pass. A base list is shared only where no cycle cut reaches outside it, and stepping
   into a place is lazy, so an `allOf` chain is read in steps linear in its length, and so is a
   chain whose every level intersects a union: a list keeps its variant parts as segments that point
   to the segments of its lists, shared by reference (copying the groups below into each list cost
   the square of the chain's length), and a segment two of its lists share is held once, so the
   levels of a diamond over a union do not wrap it again. The inline parts of a list that type some
   values are read once per list, values and form (`InlineCandidates`), and each inline union
   variant finds the first that decides at its own rank by a binary search over the latest ranks, so
   a place with a union of N inline variants next to a value list is read in steps linear in N
   (reading every part once per variant cost the square). Where no part is later than the rank (a
   union variant's, after every part), only a candidate that ends the list decides (a literal's
   first candidate, or one that lists a value in a `$ref` variant): any other is no later part, so
   it keeps every value's form. Only the parts that may end the list are read there
   (`endingInlineCandidate`), not every candidate. Four shapes take steps square in their size. Two
   of them as their types do: a cycle of `allOf`s (no list of a cycle is shared between its places,
   so each place reads each schema of the cycle once) and unions nested in unions (`oneOf > allOf >
   oneOf …`: each place reads the variant groups and inline bases of every union around it). One
   with types linear in its size: N inline `allOf` items next to a union whose variants list their
   values. Each item is a place whose list of bases holds the other N − 1 items (`partRequest`), and
   the readings of a list (its step into the property, its variant groups, its fixed base, its
   inline parts) each walk it once: N · (N − 1) list entries, about 50 executed blocks each against
   41 on the speed branch. The speed branch and origin/main build the same lists, so the shape is
   square there too. Making it linear would take a list of bases that the parts share, which every
   reader of a list would then have to read without walking it; that is a redesign of the base
   readings, not a fix. Each pair costs a lookup now, not a reading: the alternatives of a base are
   read once per pass (`BaseReadings.alternatives`), a listed alternative holds its values as a set
   (`JsonValueSet`), and a list without a base at a location of its own is not searched for one. On
   1,600 items the run takes the CPU time the speed branch takes (median of five, 1.47 s against
   1.54 s; before, 3.6 s against 1.2 s on an idle machine). Its growth test stays at the square
   bound: 11.7 times from 100 to 400 items, curvature 0.36 (12.0 and 0.37 on the speed branch). A
   second test holds the blocks of each pair below 55 (`(g(2N) − 2·g(N)) / 2N²`, which drops the
   linear work), so a reading of every candidate again fails it. A fourth with
   `--path-params-as-types`: a `$ref` into each of N templated paths whose templates agree segment
   by segment up to a placeholder inside one segment and differ only after it
   (`/files/{name}.v<i>.{ext}`, `/a/{x}-v<i>-{y}`, `/e/{id}/f(k={a},v<i>={b})`). The signatures a
   key may read are found by the path segments of their templates (`template-trie.ts`): a segment
   without a placeholder matches one key segment of the same text, and a segment with one matches
   one or more key segments, the first of which starts with the text before its placeholder (a
   `${string}` may hold a slash). Such templates all end at one node of the trie, so each key is
   checked against all N exactly (`isAssignableToTemplate`): N² checks. Above every placeholder a
   key follows one node per segment. Below one, the walk keeps only the first key segment at which
   it reaches each node, finds each child of the node at the first later key segment that matches
   its edge, and checks the segments after a template's last placeholder against the key's last
   segments. That admits more templates than the rules do (a segment between two placeholders may
   match anywhere after the first), which the exact check filters, and it bounds the walk in
   characters. The key's C characters are read once: each segment is looked up among the literal
   texts of the whole trie and walked once through one trie of the leading texts of all templates
   (`template-key-index.ts`), which gives each segment the ids of the texts it matches and each id
   its positions. The walk then compares ids only: a node finds each of its k children by a binary
   search of that id's positions, or reads the ids left in the key where that meets fewer, so a key
   of L segments that reaches nodes with K edges out of them and T templates costs O(C + K·log L +
   L·T) steps, of which O(C) read characters, and keeps no set of states. A state per node and key
   segment cost the square of one key's segments (`/{a}/s/…/s`, 1.5 s at 4,000) and overflowed a
   `Set` at 8,000; a node that read the rest of the key for its children, walking a leading text at
   each segment, cost the paths times the key's segments times that text (13 s for 1,000 paths
   `/{p}/c<i>/a…a{q}/zzz` beside a key that holds every `c<i>`). `paths` is an intersection where a
   template covers a literal path whose type it rejects (`/r<i>/{id}` beside `/r<i>/me`) or where
   templates overlap (ADR-047), and every `$ref` into it indexes that intersection. Its parts,
   whether it is `never` and its parts by key are read once per evaluator and kept where they
   expanded no reference, which is all that spends the evaluator's budget, so keeping them changes
   no answer and no budget (`free-results.ts`). A key then reads only the parts that may hold one of
   its shapes (a `${boolean}` placeholder gives two, `true` and `false`): a property of its text
   from one map over all parts, a template it may match from one trie over all parts, or a part
   every key reads (a `[key: string]` signature, a key type not modeled), in part order
   (`intersection-reads.ts`). A part left out reads nothing for any shape without expanding a
   reference, and a part where one shape reads nothing is `missing` for the whole key, so leaving it
   out changes no answer. Every part is still read for a key that is not modeled or that has a shape
   every object has (`toString`), and where a part is not an object type; the keys of generated
   paths give none of these. Reading every part at each `$ref` cost the `$ref`s times the parts
   (12.3 times from N to 4N for N resources, 13.4 for N pairs of identical templates), and so did
   reading every part for a key of several shapes (10.3 times for N resources `/r<i>/{flag}/{id}`
   with a boolean `flag`, 12.0 with two boolean placeholders), and the never check scanned every
   member for each key on top (52.8 times for N literal paths beside two overlapping templates).
   Every other shape the growth tests generate is linear in the document. Tests count the work as
   the blocks of the package's sources a whole run executes (parse, transform, print), read from V8
   precise coverage with exact counts in a child process without the optimizing compilers (with
   them, inlining dropped counts and the totals changed from run to run; without them, every count
   is the same in each run). No loop written in the sources can leave itself out of that count.
   Every scenario runs `openapiTS` on a document of N, 2N and 4N units (`test/growth/`), but one:
   `--dedupe-enums` shares enums per request only in the exported per-object transformers
   (`openapiTS` shares them at the end of the run), so many enums on one context go through
   `transformSchemaObject`, the only public entry point that reaches that cache. A linear shape must
   grow below 6 times from N to 4N and have a curvature `(g(4N) − 3·g(2N) + 2·g(N)) / (g(4N) −
   g(N))` below 0.01; exact linear counts have 0 to 0.003, and a square term has 0.4 times its share
   of the growth. The linear shapes: the chains, plain, of unions as items and of unions of their
   own; the diamonds, with and without `--enum`, over a union and of unions; a wide union; a
   document of many operations with default options, with `--enum --enum-values` and with `--enum
   --dedupe-enums` (an enum per model); an inherited discriminator of many mapped members, with and
   without `discriminator-values`, and one whose members all conflict; an object of many properties,
   required or optional; an enum of many values, with and without `--enum`, and under `--enum` next
   to a `$ref` base whose enum lists the same values (each value is looked up in a set of the base's
   values, `JsonValueSet`); the twelve template key shapes of ADR-047 under
   `--path-params-as-types`; a `$ref` into each path of N resources whose template covers a literal
   of another type, of N such resources whose template has one boolean placeholder, a last one or
   two, of N pairs of identical templates, and of N literal paths beside two overlapping templates,
   each also checked function by function (no function's own second difference may reach 0.01 of the
   growth of the whole run, `superlinearFunctions`); a `$ref` into each of many paths, and into each
   of many template paths under `--path-params-as-types`, of the twelve shapes of ADR-047 but the
   five that differ only after a placeholder inside a segment, and of three whose templates share
   their first text (`/api/{id}/items<i>`, `/{id}/items<i>`, `/api/{id}/items<i>.{format}`; indexing
   the templates by their first text gave curvature 0.19 there); a `$ref` into a template of many
   segments next to one of three placeholders, checked by the ratio alone (the overlap check sorts
   the key's words, ADR-047, whose logarithm leaves curvature 0.013); one and ten templates of many
   equal segments after a placeholder (`/{a}/s/…/s/x<i>`), by the ratio alone for the same reason;
   an unknown fix whose name quotes a long text the URL redaction reads; a YAML document of many
   alias levels the expansion check refuses; and many deduped enums on one context of the per-object
   transformer. A dense cycle is checked by the ratio alone (linear in the document, which grows
   with the square of the cycle). The four square shapes must grow below 20 times (a square is 16, a
   cube 64); the fourth is checked in the five ADR-047 shapes it covers. Work inside a native
   built-in (`JSON.stringify`, `Array.prototype.includes`, spreads, `String.prototype` scans,
   regular expressions) is not a block of the sources and is not counted. Where that work grows with
   the input, a proxy counts the built-in's reads instead (`test/growth/counting-reads.ts`): the
   `required` list of an object, which the object rule now reads into a set once, and the new nodes
   of the template path rewrite. Two more counters wrap built-ins for one run: the code units
   `String.prototype.slice`, `substring`, `substr` and `split` return (`test/growth/sliced-text.ts`;
   a `$ref` into a template with a long first segment, or a long text before a placeholder, copies
   text linear in it, where a lookup of each prefix copied the square), and the entries read out of
   sets by iterating them (`test/growth/iterated-sets.ts`; copying the `required` set once per
   property reads it N times, as would copying the base's values per value of an enum over a base
   enum, or the children the trie walk has found per child it finds). The groups of identical path
   templates were copied once per path with a spread; they are filled in place now, and no test
   watches that copy. Regular expressions are checked by recheck. The result is the same.
5. With `discriminator-values` (opt-in): a declaration counts only if it allows exactly the
   discriminator's values; `null` is another value, a `const` is its value alone. The patches of
   one member from several owners compose into one property with the values of all of them,
   whatever the owners' order (the union lists them in document order).
   `DISCRIMINATOR_VALUE_NOT_ALLOWED` stays.
6. The variants of a `oneOf` next to own keywords or `allOf`, and of an `anyOf` there under
   `anyof-properties` (for a `type` list, in its listed types), are bases of the places in those
   keywords (`BaseSchema.variant`), also inside a base: a `$ref` variant at its target, an inline
   one at its pointer (`.../oneOf/1`) or, at the place itself and inside an inline part, typed
   inline at the variant's own path, as `variantTypes` prints it; a value an inline variant does not
   list is no value of that variant, as at a base (not kept in its own form, as next to an inline
   `allOf` part). The `allOf` bases decide first; where none types a value in another form, each
   variant decides on its own (its first part that does, as for `allOf`), and a value takes the form
   of every variant that admits it: `IpKind | IdentityKind` for `kind: [ip, identity]` next to
   `oneOf: [Ip, Identity]`, and `PetMode.a | "a"` where one variant prints the enum and another a
   literal or any string, which is right against each variant. One expansion meets each schema once
   per variant (the key is the pointer and the variant), so a base two variants share is read for
   each, and the order of the variants does not change the type. Two groups that print a value alike
   (the same literal from two bases) print it once. A value no variant admits keeps its form,
   without a warning (the document leaves the place no value, and another variant may yet be added).
   A union without other keywords is the place's whole type, and its variants stay the alternatives
   of a value. Settlement after callbacks reads these choices as any other.
7. The place intersects every union in its bases, not only its own `oneOf`. A base whose whole type
   is a union (`allOf: [{ oneOf: [A, B] }, …]`, a `$ref` item to such a schema, its `anyOf` too,
   since nothing else is there to make `anyOf` a union with) is `(A | B) & …`, so its variants are
   variants of the place; a variant's own union is more variants of the place (a variant key each,
   the outer holder kept). At the union's own level its variants stay the alternatives of the
   base's value (`BaseSchema.isAlternative`: no variant group there, the base decides as one, and
   a variant's alternatives are read from its own parts, without the parts of its inner unions);
   below that level, after a step into a property or an item, each variant is intersected like any
   other. An inline union of an earlier `allOf` item decides a later item's enum only as a literal,
   as an inline part does: the earlier item's variants take the later item's enum in turn, and two
   enums each typed by the other's members are `never` (`{ p: PropUP } & { p: PropUOneOf0P }`).
   Where a part after the place lists the value in its enum, the earlier union's variants are typed
   by that enum, so the place takes it too, a literal included (`allOf: [{ oneOf: [{ s: [x] }] },
   { s: { const: x } }, { s: [x] }]` prints `CatS` three times, as rc.16 did; reading the earlier
   union first gave the literal `CatOneOf0S`, an enum printed nowhere there). A value such a union
   lists in a schema at a location of its own (a `$ref` variant, or a `$ref`
   item of one) takes that schema's member, since that enum is printed as it is:
   `{ allOf: [{ oneOf: [$ref: X, { enum: [y] }] }, { enum: [x] }] }` is `(X | RootOneOf1) & X`
   (rc.15 and rc.16 printed the later item's own enum, `never`). The place's own union is a later
   part than its own keywords and `allOf` (its variants are typed without them), so its variants
   decide there. Each inline schema intersected at a place has a rank, a path of positions (its
   own keywords first, then each `allOf` item in order, then the union's variants after the parts
   of the schema that holds the union), and one decision gives a variant its printed form: the
   first inline part that types the value at the variant's rank. A variant is listed as a target
   in that form, so an earlier item and the variant agree when a later item retypes the variant:
   `allOf: [{ s: [a] }, { anyOf: [{ s: [a] }] }, { s: { oneOf: [$ref: Mode] } }]` prints `Mode.a`
   at the first item and at the variant (both were typed by the variant's own enum, `never`).
8. A base typed at its own location whose own values took the forms of its unions' variants (rule
   6 at the base's place) is printed in those forms, so a child takes them too: each variant of that
   base (`BaseSchema.holder`, the base's pointer) gives the child's value its form, with the
   base's own member where a variant keeps the value's form or none lists it, and the base's own
   form for a value the base lists in it. `Child: allOf: [$ref: Pet, { s: { const: b } }]` with
   `Pet: { s: [a, b], oneOf: [{ s: [a] }, { s: [b] }] }` prints `s?: PetOneOf1S`, as `Pet.s`
   prints `b`; before, the child took `PetS.b`, `never` against `Pet.s`. One `$ref` variant of two
   unions is one variant group per holder.
9. A place whose values typed by a variant's enum print exactly as the union it is intersected
   with prints that type once: `Root: { allOf: [{ enum: [x] }], oneOf: [{ enum: [x] }] }` is
   `RootOneOf0`, not `RootOneOf0 & RootOneOf0` (rc.16 printed `Root & RootOneOf0`, `never`, and the
   build before this rule the repeated form). Only such members are left out (noted on the reference
   by a symbol key, compared with their `--enum` values, which decide the printed members), so every
   other intersection prints as the document writes it (`Two & Two` for two `allOf` enums of one
   place stays). The run's end joins the requests of one enum in a union only where one admits fewer
   values than the whole enum; requests that each admit the whole enum stay as they are, as the
   original printed two variants whose enums `--dedupe-enums` joins (`X | X`).

Known limits, kept on purpose:

- A legacy (TypeScript node) callback that changes the node it was given in place and hands it
  back (`ts.addSyntheticLeadingComment`) is a replacement that cannot be read: `Cat.mode` keeps
  the whole enum (`PetMode`), wider than the document but not `never`. rc.16 printed the same;
  rc.15 printed `"a"`, `never` next to `PetMode`. Reading TypeScript nodes would take a second
  printer.
- A callback that types the narrowing property itself (`transformProperty` giving `Cat.inl` the
  raw type `"a"` next to `Pet.inl: PetInl`) makes the place `never` by the user's own type, in
  rc.15, rc.16 and now: the generator does not rewrite a type a callback returned.
- A variant's own union is read as more variants of the outer one (rule 7), so a place next to
  `oneOf: [Mid]` with `Mid: { oneOf: [Pet], mode: { const: c } }` prints `PetMode.c | "c"`: one
  extra literal that intersects away.
- A value next to two bases of different forms (`Pet` prints the enum, `Pet2` a literal `"a"`, both
  `allOf` items) is `never` in every form; the place keeps the first base's members, as before.
- The run patches a discriminator member's value into the schema object the loader gave it, in
  place. Where one object is two members' schemas (YAML anchors give that), the second member
  prints the first one's value. This is the old loader bug, open here and fixed on its own after
  this batch; the growth scenarios give each member an object of its own.
- Two shapes stay `never` as in rc.15 and rc.16: `allOf: [{ m: { oneOf: [{ enum: [c] }, $ref: E0]
  } }, { m: { allOf: [{ const: c }, { enum: [a, c] }] } }]` (the second item's own `allOf` of a
  `const` and an enum is typed by its values, against the first item's variants), and `allOf:
  [$ref: EX], oneOf: [{ enum: [x] }]` (the place's union of an inline enum next to a `$ref` enum
  base). Each needs its own form for a part the place does not read as a base; no corpus document
  has either.

Output changes against rc.16 (the release with the regressions): the cases above. Against rc.15:
the excluded and replaced bases, and `discriminator-values` with `null` and with two owners, print
as rc.15 did; the `never`s rc.15 had
(a part with `allOf` and `enum`, a nullable member next to an owner's enum, a `const` next to a
base enum) now have values, and so does a place next to a `$ref` variant's enum. A nullable
`const` or enum next to a base that does not admit `null` prints `PetMode.a | null`, as rc.16
did; only the warning now names `null`. A legacy `postTransform` that hands back the node it was
given now leaves `Cat.mode` narrowed (`PetMode.a`; rc.16 printed the whole `PetMode`).

Measured on the compat corpus (origin/main against this build, the 1,806 JSON documents, Node
API): default, `--fix all`, `--enum`, `--enum --exclude-deprecated`, `--enum --enum-values
--dedupe-enums` and `--enum --conditional-enums --fix all` print the same output and warnings.
`--enum --fix all` changes 2 documents (a third differs only by a remote `$ref` that failed to
load with another HTTP status), both back to the rc.15 output: ix-api.net types two
discriminator properties by a one-member enum instead of its member (the same type), and
rebilly.com types the property added to members of two owners by the first owner's enum
(`CouponRestrictionType.discounts_per_redemption`) instead of the second's, as rc.15 did: the
second owner no longer reads the first owner's added property as the member's own declaration.
Both owners `Omit` the property, and both outputs compile. The `never` cases above have no
instance in the corpus (it runs no callbacks).

Speed: a 22-level `allOf` diamond and a dense cycle of 9 schemas (each an `allOf` of all others)
took minutes with rc.16 and take tens of milliseconds now (18 levels / 8 schemas: 2.7 s / 7.2 s
in rc.16, 20 ms now). A 2,400-schema `allOf` chain under `--enum` takes 0.6 s in the CLI, as in
rc.15 (0.5 s; rc.16 2 minutes), and a 24-level diamond closed into a cycle takes 15 ms (the
tests count executed blocks now, rule 4). Real documents under `--enum` (median of three):
api.github.com 1.8 s rc.15, 1.4 s rc.16, 1.3 s now; Microsoft Graph 5.0 / 6.0 / 5.6 s;
cloudflare.com 3.1 / 3.1 / 3.3 s; stripe.com 0.63 / 0.64 / 0.65 s. Peak memory on Microsoft Graph
under `--enum`: 1.11 GB rc.15, 1.15 GB rc.16, 1.12 GB now.

With the settlement read at real steps and the `$ref` variants read as bases, the compat corpus
prints the same as above but for one document: cloudflare.com under every `--enum` set types the
`kind` of the proxy endpoint request body next to `oneOf: [ip-create, identity-create]` as
`IpCreateKind | IdentityCreateKind` instead of its own enum, which was `never` against each
variant. The review specs that keep `null` print as rc.16 does, and the callback repros print as
rc.16 or better but for the two known limits. Real documents under `--enum` (median of three,
rc.15 / rc.16 / now, on a busier machine): api.github.com 1.6 / 1.7 / 1.5 s; Microsoft Graph
5.0 / 5.3 / 5.1 s; cloudflare.com 3.4 / 3.2 / 3.9 s (single runs of rc.16 and this build range
4.0 to 6.2 s each); stripe.com 0.76 / 0.86 / 0.83 s. Peak memory on Microsoft Graph: 1.14 GB in
all three; on cloudflare.com 0.98 to 1.08 GB rc.16, 1.08 GB now.

With shared variant bases read per variant, inline variants read as bases, unions settled per
variant, `X[number]` and `NonNullable<X>["k"]` stepped into, and the choice notes kept off the IR,
the compat corpus prints the same by default, with `--fix all` and with `--enum
--conditional-enums --fix all`; under every other `--enum` set it changes the documents above and
two more groups, each a `never` the document did not mean: the 22 GitHub documents type the
`status` of the check-run request bodies next to `oneOf` / `anyOf` of inline variants by the
variants' enums (`...OneOf1Status | ...OneOf0Status`) instead of their own enum, and
cloudflare.com does the same for `Realtimekit_StorageConfig`; under `--enum --fix all`
vercel.com types a DNS record's `type` next to its `anyOf` variants alike. The published
declarations equal rc.16's (`public-declarations.test.ts`). Microsoft Graph under `--enum`
(three runs each, a busy machine): user time 7.8 / 8.4 / 8.5 s (rc.15 / rc.16 / now), peak memory
1.10 to 1.16 GB in all three; api.github.com 1.43 / 1.47 / 1.42 s; cloudflare.com 4.3 / 7.6 /
4.0 s; stripe.com 0.77 / 0.78 / 0.79 s.

The same changes also give cloudflare.com under `--enum --fix all` one more group: the
`filterCombination` and `kind` of the four Workers Observability request bodies whose filters
are `workers-observability_filter_node & ({ … } | …leaf)` are typed by the enums of the
`workers-observability_filter_node` variant they repeat
(`WorkersObservability_filter_nodeAnyOf0Kind`) instead of copies of the same values at each path,
which were `never` against that variant.

With the unions of `allOf` items and of variants read as variants, a child typed in the forms of
its base's variants, repeated intersection members printed once, the choice note kept under a
symbol, and an earlier item's `$ref` variant read where it lists a later item's value (rules 7 to
9), the compat corpus prints exactly as the build above under all seven option sets (the defaults,
`--fix all`, `--enum`, `--enum --fix all`, `--enum --enum-values --dedupe-enums`, `--enum
--exclude-deprecated`, `--enum --conditional-enums --fix all`): none of these cases has an instance
in it. Against rc.16, the properties whose type is `never` though not written so (a TypeScript walk
of every exported type, six levels deep) never grow and drop in every `--enum` set that changes:
4,963 → 4,919 under `--enum`, 4,771 → 4,727 with `--exclude-deprecated`, 4,957 → 4,913 with
`--enum-values --dedupe-enums`, 5,059 → 4,927 under `--enum --fix all` (each GitHub document loses
2, or 6 with `--fix all`); `--conditional-enums` prints as rc.16. The print-parity properties pass
30 runs in a row with random seeds (each of the four reported seeds pinned, and -1299543768, an
item's `anyOf` variant typed by the place's own `oneOf` variant). A child reads its fixed base's
variant groups at every place, and the groups of each place's list were found by walking all of it;
each place below a long `allOf` chain has a list of its own around the shared ones, so a
2,400-schema chain took 1.3 s instead of 0.8 s and a 4,800-schema chain with a union at its root
ran out of stack. A list's groups are now joined from the cached groups of the lists it holds (a
unit test counts one read of each list). That join still copied the groups below into each list, so
a chain whose every level holds a union took steps square in its length; the groups are now
segments shared by reference (rule 4). The 2,400-schema chain takes 0.33 s (0.55 s in the build
above), and the 4,800-schema chain with a root union 0.65 s, as in the build above. Real documents
in the CLI under `--enum` (median of three, rc.15 / rc.16 / now): api.github.com 1.36 / 1.42 / 1.48
s; Microsoft Graph 5.1 / 5.3 / 5.3 s; stripe.com 1.03 / 1.03 / 1.08 s; cloudflare.com 3.2 / 3.3 s
for rc.15 / rc.16, and in three interleaved runs 4.75 to 4.88 s for rc.16 and 4.84 to 5.02 s now
(the machine slowed during the runs).

With the printed form of variants (rule 7), shared variant segments, a segment two lists share held
once (rule 4) and the lost note read by the enum's name (rule 2), the compat corpus prints exactly
as the build above under the five `--enum` sets, so the never-scan against rc.16 stays at the
counts above (4,919, 4,727, 4,913, 4,927, and 0 with `--conditional-enums`). The parity properties
draw a `$ref` to an enum in later `allOf` items and pass 30 runs in a row with random seeds, the
two reviewer fuzz cases (21-45 and 23-13) and the patternProperties seeds 1688948567 and -873301231
pinned (two empty enums `--dedupe-enums` joins print `A | A`, which origin/main joined into one).
The growth tests count executed blocks (rule 4). No test of the package names a clock
(`no-wall-clock.test.ts` reads each test's syntax tree): no reference to the global `Date` or
`performance` as a name, a property or a string key read by an access or `Reflect.get`, but
`Date.UTC` and `Date.parse` called with arguments, and no `perf_hooks`, `hrtime`, `uptime`,
`cpuUsage`, `Temporal`, `Intl.DateTimeFormat`, `console.timeEnd` or `monotonicNow`; a growth test
starts no timer either. A key computed at run time, a clock read in a child process and a duration
the test runner measures are not found; no test does any of these. Every regular expression
literal of the package's sources is checked by recheck (4.6.2, fixed seed); the two expressions
built at run time are the character classes of `identifier-text.ts` (one identifier character at
the start, and one invalid character at a time), linear by their form, and the test lists them, so
a new one fails it until it is argued for. recheck found three of them
quadratic: two of the raw-text reader of the settlement (an open string or comment searched
for its end from each opening, and a run of spaces split two ways around `?`) and the collision
message of Redocly (`Renamed (.+) to (.+)`); all now read in linear time, with the same matches on
closed text. Counted steps also found a diamond of `allOf`s over a union quadratic (each level
wrapped the union's segment again); it is linear now.

The printed form of variants (rule 7) made one place square: a union of N inline variants next
to a value list read every part of the place once per variant, so 51,200 variants took 34.7 s
(4.4 s before). The steps the code reported itself did not see it, and the round-5 copy of the
variant groups passed those tests when it did not report its loop. The inline candidates of a list
are now read once (rule 4), and the tests count the blocks the sources execute instead: they fail
on that wide union (10.6 times from N to 4N), on the round-5 copy of the groups (7.3), on segments
that are not memoized, copied or not shared, on decisions read again at each step (12.5), and on a
scan of every component name per component (curvature 0.04, ratio still 4.3). Two of the
review's mutants still pass: one that also compares segments by their JSON text, and the same
component scan written with `Array.prototype.includes`. Both do their extra work inside a native
built-in, which the count does not see (rule 4). The first adds no square term today: a shared
segment is one small object at every level, so the text it serializes grows linearly (a chain of
`allOf`s over unions: 98,183, 198,383 and 398,783 characters at 50, 100 and 200 levels; a diamond
over a union: 13,488, 28,518 and 58,578 at 6, 12 and 24 levels).

On the speed branch (ADR-047), every growth scenario runs `openapiTS` (rule 4): the proxy guards of
the discriminator scan and conflicts, the path key overlaps and the member reads became scenarios,
and they fail on the code those guards were written for (the discriminator scan and conflicts of
origin/main, the member reads of origin/main, and an overlap check of every key against every
template). Two proxy guards stay, for work inside native built-ins: the new nodes of the template
path rewrite (origin/main's rewrite copied the IR, 2,805 new nodes against 705) and the reads of an
object's `required` list (a lookup per property read it 15 times as often from N to 4N). The
scenarios found two square shapes that were not written down: a `$ref` into each of many template
paths, now linear, and the inline value parts of rule 4, now as fast as the speed branch. They fail
on the review's quadratic loops in the base readings, the path templates, the enum rule, the type
printer, the alias expansion, the URL redaction, the dedupe footer, the object rule and the
discriminator scan.

## Amendment (2026-12-27): the generator says which references it chose

The run's end joins the requests of one enum in a union, and rule 9 above did so only where one
admits fewer values than the enum. That test stood in for the real question, who chose the enum,
and gave a wrong answer in rc.17: a value next to a `oneOf` whose variants `--dedupe-enums` gives
one enum printed it once per variant (`type: EvalItemType | EvalItemType`, openai.com).

`baseValuesType` types the values of a place by the enums of the schemas it is intersected with,
and now notes each reference it returns (`notedPlaceValues`), under a symbol key as the notes of
`BaseEnumChoices` are, so it is no part of the public IR types; a walk that copies a node keeps
its notes (`mappedIrNodes`). The run's end joins the requests of an enum in a union where one of
them is noted, whether they admit the whole enum or not, and whoever wrote the union:

- one place with several values: `UserType | AssistantType` that became one enum is `UserType`;
- a `oneOf` of the document under an `allOf` base, whose variants the base's enum types:
  `PetMode.a | (PetMode.b | PetMode.c)` is `PetMode`.

Variants with enums of their own have no note and keep their members (`X | X` for a `oneOf` of two
enums that `--dedupe-enums` joins), as the original prints them. This replaces the last sentence
of rule 9, and rule 4 of the amendment of 2026-11-17 holds for noted references.

Alternatives: a second exception next to the test of the values (two reasons to join, and the next
case needs a third); a note on the union that `baseValuesType` writes (tried first: it misses the
unions that the document writes over references the generator chose); a field on the public IR
types (a promise to users); and removing repeated references from every union (changes output that
is the same as the original's).

## Review trigger

Upstream merges one of the PRs above with a different default or flag: decide whether to follow
it. A tester reports that `all` changed their output on an update in a way they did not expect.
The 2.0 planning.
