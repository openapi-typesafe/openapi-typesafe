# ADR-027: Checked `--enum-values` types, discriminator value warnings, required-only variants

- Status: Accepted
- Date: 2026-11-04

## Context

The full-corpus check of 1.0.0-rc.1 left about 27 documents whose `--enum-values` output does not
compile, for several reasons:

| Cause | Example | Our bug? |
| --- | --- | --- |
| The array type indexes a key the generated type does not have (`definitions`, `allOf/3`, `items`, an operation's `parameters/0`) | codat, dnd5e, enode | yes |
| A property of a schema whose type is `unknown`: `anyOf: [{ required: [a] }]` next to `properties` gives `Props \| unknown` | 22 GitHub documents, rudder | yes (the array) |
| An `anyOf` member that is an array of the enum next to a member that is not: the location drops the member, the union is not an array | stripe, here.com | yes |
| An `allOf` of enums with different values: the type is their intersection | GitHub discussion state, nexmo, motaword | no: the document |
| A discriminator value that the member's property enum does not list: the generated property is `never` | spotify, bitbucket, openai | no: the document |
| Objects that cannot meet: `type: null` with object variants, `allOf` items with different required enums | vercel, sendgrid | no: the document |

The array type is the location of its schema (`FlattenedDeepRequired<components>["schemas"]["A"]["b"]`),
as upstream writes it, and where it compiles it must not change (ADR-021).

## Decision

1. **Check each array against the generated types.** After the document is transformed, a small
   evaluator (`type-evaluation.ts`) reads the array's location type the way TypeScript does, over
   the generated declarations and helper types. Its answers are sure: a key is missing only where
   TypeScript reports it, a value is excluded only where the type is made of other literals, and
   every type it does not model counts as holding the values. It follows these TypeScript rules,
   because the corpus needs them:
   - `Extract<T, { k: unknown }>` keeps only members with a written, required `k`; an index
     signature does not count. With no such member the location types nothing.
   - `Omit<T, K>` drops the keys `K`, and over a type with a string index signature keeps only
     the index signatures (`keyof T` is then all strings).
   - An intersection is `never` where `null` or `undefined` meets an object, or where objects
     share a property whose literal types have no value in common and one of them requires it
     (`{ a: "x" } & { a: "y" }`).
   - Unions of intersections are distributed, as TypeScript normalizes them. A union with an
     `unknown` member is `unknown` (`{ a: X } | unknown | { m: Y }`), with an `any` member `any`,
     so `Extract` over it finds no member.
   - `$Read<T>` and `$Write<T>` (`--read-write-markers`) are the objects `{ readonly $read: T }`
     and `{ readonly $write: T }`; they hold no enum value.
   - Where one part of an intersection declares a property, the index signatures of the other
     parts do not take part in its type (`{ a: X } & { [key: string]: Y }` gives `X` for `a`).
   The expansion budget counts references only, so the checks after a large evaluation still run.
2. **Where the location type surely fails, the array is typed by its own values**
   (`ReadonlyArray<"a" | "b">`). That is the default: the original does not compile there. Every
   other array keeps its type, byte for byte. An empty enum is typed `never`, and the
   `ReadonlyArray` helper of `never` is `never` too (`never` extends an array), which not even
   `[]` is; its array is `readonly never[]`.
3. **A schema that admits none or only some of its own values** (an `allOf` of different enums,
   a discriminator value the enum does not list) gets the same array, all of its values listed,
   and a warning that names the array and the excluded values. We list the schema's own values,
   not the intersection: the array documents the enum as written, and an empty array would hide
   the contradiction in code that reads it.
4. **Discriminator values.** Every Discriminator Object member whose value (mapping key, or the
   schema name without one) its own property `enum` / `const` does not allow gets a typed warning
   (`findDiscriminatorValueConflicts`), naming the rule and the mapping entry to add. The output
   does not change: the value the generator adds is what the rule gives. A member that inherits
   through an `allOf` chain counts too, up to a schema with its own discriminator of the property.
5. **Required-only variants** (`anyOf` / `oneOf: [{ required: [a] }, …]` next to `properties`):
   the original type compiles (as `unknown`), so the corrected type
   `WithRequired<Props, "a"> | …` is the opt-in fix `anyof-oneof-required` (ADR-021).
6. **TS2502 of a recursive JSON value schema stays documented** (docs/advanced.md, Limits). A clean
   fix declares each schema of such a cycle as a named type alias and writes every `$ref` inside
   the cycle with that name; that changes where the type of a `components` member is declared and
   adds exported names, for every user of those schemas. It is an output design change for 2.0
   (with `--root-types`), not a fix of 1.x output.

## Alternatives

| Option | Pro | Con |
| --- | --- | --- |
| Evaluate the generated types (chosen) | One rule for every cause; output that compiles stays | An evaluator that must follow the helper types the generator writes |
| Simulate each cause on the document | No evaluator | One walk per cause, and new causes slip through |
| Type every array by its values | Simple, always compiles | Changes every array, also the compiling ones (ADR-021) |
| Run the TypeScript checker | Exact | Far too slow, and TypeScript is only a peer dependency |
| List only the admitted values | The array matches its location | Hides the contradiction; an empty array of a non-empty enum |

## Consequences

- A helper type the generator adds later must be taught to the evaluator, or arrays through it are
  never retyped (safe: they stay as they are).
- The parity property tests skip outputs with a retyped array (`hasRetypedEnumValues`), the same
  way as the other default fixes of output that did not compile.

## Amendment (2026-11-11): index signatures by key type

With `--path-params-as-types` a templated path is an index signature of `paths`
(`` [path: `/orders/${number}`] ``). The evaluator read any key that names no property through the
first index signature of the object, so `FlattenedDeepRequired<paths>["/orders/{id}"]` read
`/users/${number}` when that path came first, and an enum of `/orders/{id}` counted as excluded:
a false `ENUM_VALUES_EXCLUDED` warning, and an array typed by its values, depending on the order
of the paths. The check also ran before the location was rewritten to the template, so it did not
check the type the output has.

1. **The check reads the output.** The `paths["<url>"]` references are indexed by their template
   before the check, so it evaluates exactly the location the array is written with.
2. **A key reads the signatures TypeScript picks** (`findApplicableIndexInfo`): a literal key its
   property; otherwise every signature whose key type admits the key, intersected; a `string`
   signature only where no other one applies; `T[A | B]` is `T[A] | T[B]`. The key types of the
   raw template keys the generator writes come from the document's paths (`templateKeyTypes`), and
   the match is the checker's own (`isAssignableToTemplate`). A signature or raw key of a type the
   generator does not write for a path is opaque, so it never counts as an error.
3. **A record value whose index signature holds other types.** Since rc.5 the index signature next
   to `properties` also holds their types (`withPropertyTypes`), and next to `patternProperties`
   it always held the patterns' types, so `Stats[string]` of an `additionalProperties` enum read
   `"x" | "y" | number`: the location admits the values, the check kept it, and the array accepted
   `5`. Where the signature surely holds more than the value (`isWidenedIndex`, the same rule the
   `$ref` pointer walk uses, ADR-026), the array is typed by its own values; the rule reads the
   document, so a property type the signature admits already counts too, which writes the same
   type differently. Next to `allOf` / `anyOf` / `oneOf` the `[string]` location stays: it compiles
   and is not surely another type. The `unevaluatedProperties` value of the
   `unevaluated-properties` fix follows the same rule (`isWidenedRecordValue`), and its signature
   also holds the declared types of `allOf` / `anyOf` / `oneOf` members, so next to those its
   array is typed by its values too.

## Amendment (2026-11-12): locations that admit more than the values

The check asked only whether a location admits the array's values, not whether it admits more.
`FlattenedDeepRequired` reads an array member as its items, so a tuple is the union of its
elements, and the location leaves the `anyOf` / `oneOf` position out (`enumValuesPointer`, so
names stay stable), so a union member reads its whole union. Both compiled and accepted the
siblings' values: `prefixItems: [{ enum: [asc, desc] }, { enum: [name, date] }]` typed `pairValues`
and `pairValues_2` both by the tuple, so `"date"` was an item of `pairValues`; with the
`prefix-items` fix the open tuple reads `unknown`, so `5` was too. ADR-021 counts such output as
wrong, not as output to keep.

1. **A location that surely admits more is typed by the values.** After the values are admitted,
   the array is typed by its own values (`widened`, no warning) where the location type surely
   admits another value: a string or number literal it does not list, `true`, `false`, `boolean`
   or `unknown`, also as one member of a union (whatever its other members are). A wide type such
   as `string` or `string & {}` is not sure: the enum's own type may be open
   (`additionalProperties: true` on a string enum gives `"a" | "b" | (string & {})`), so such a
   location keeps its type. This is a rule of the check, not of tuples: union members with other
   values change too, also in the inherited upstream tests (`enumValues with unions`, `nested
   union types`, `deeply nested unions`), where each member's array read the values of every
   member. The check reads the location as TypeScript reduces it, so the compat harness can
   check the rule with the TypeScript checker on the golden output
   (`enum-values-widened-location`): a literal next to its keyword is the keyword
   (`"a" | string` is `string`, so wide), an intersection holds the literals every part admits
   (`("a" | "b") & "a"` is `"a"`, as where a parent property and `oneOf` members both list
   values), and `Record<string, V>` is the object `{ [key: string]: V }`, whose signature gives
   way to a property another part declares (an object schema with no properties next to a
   `oneOf`), where the evaluator stopped before.
2. **Tuples are read inside `FlattenedDeepRequired`.** The evaluator counted every tuple as
   opaque. Inside the deep helper it now reads a tuple as the array of its items (`tupleAsArray`):
   the union of its elements, `undefined` for an optional one, and the item type of a rest element
   (a rest element of another type stays opaque). That is how `Extract<T, readonly unknown[]>[number]`
   reads it, so a location through a tuple is checked like one through an array. Outside the deep
   helper a tuple stays opaque.
3. **Names and locations stay.** A tuple element is still typed at the tuple's location, so its
   array keeps its name (`pairValues`, `pairValues_2`) and a tuple whose elements admit only the
   array's values (one enum element, or the same enum in each) keeps its type, byte for byte. A
   location per element (`prefixItems/0`) would rename the `--enum` declaration and the array of
   every tuple element, also where the output is right; that is a change of names, not of a wrong
   type, so it is not made here.

## Amendment (2026-11-12): objects, arrays and tuples admit more

Point 1 of the amendment above counted only literals, booleans and `unknown` as surely other
values. A location whose member is an object (`anyOf: [{ enum: [a, b] }, { type: object }]`), an
array or a tuple (a `prefixItems` element next to a nested tuple) admits values of that kind,
which no `--enum-values` array lists (its values are strings and numbers), so each item was typed
`"a" | "b" | { x?: string }`. Such a member now counts as another value too, `readonly` arrays
and `Record<string, never>` included. The compat rule `enum-values-widened-location` counts every
object type of the TypeScript checker the same way.

## Amendment (2026-11-15): a record value in a union variant

`FlattenedDeepRequired<…>["Stats"][string]` of an `additionalProperties` enum in an `anyOf` /
`oneOf` variant: the location is the whole union, and `[string]` of a union needs every member to
have a `string` index signature. Next to a member without one (a `string`, an object without a
record), the index does not compile (TS2537), but the evaluator read a key with no matching
signature as opaque, so the array kept that type. A `string` or `number` key that no signature of
an object admits, and a `string` key of a primitive or an array, are now missing, so such an array
is typed by its own values. Next to `null` the type keeps `[string]`: `FlattenedDeepRequired`
drops `null`, so the index compiles. The `[string]` index is a keyword type now, as it is printed.

Changes from rc.12: these arrays, which did not compile, are typed by their values.

## Amendment (2026-11-15): where an exploded parameter's keys are

An exploded `form` query parameter (`style: form`, `explode: true`, an object schema) puts its
keys on the query object itself, so the `exploded-query-objects` fix types them there. The values
pointer of an enum inside it still named the parameter (`["query"]["filter"]["status"]`), a key
the query object does not have (TS2339). A `$ref` to such a parameter from a path or operation
list read the parameter's own name in the same way, also without `--enum-values`.

1. **The pointer follows the type, not the document.** A schema request carries a
   `TypePlacement`: the location path where the schema is in the document, and the type path
   where its type is. The values pointer swaps that prefix (`enumValuesPointer`), so an enum in an
   exploded parameter reads `["query"]["status"]`. Nested requests keep their caller's placement.
   The ref-pointer walk gives the same placement to a `$ref` into such a parameter.
2. **A `$ref` to an exploded parameter** in a parameter list is typed by its schema, as the inline
   parameter is.
3. **The evaluator reads `Partial<T>`.** The check that proves a values pointer compiles read
   `Partial` (the type of an optional query object) as opaque, so a wrong pointer through it
   passed. Inside `FlattenedDeepRequired` it is now its argument, as TypeScript reads it, and a
   key the argument lacks is missing; outside, it stays opaque (its values may be `undefined`).

Changes from rc.13: these pointers, which did not compile, name the key where the type puts it.
In a quarter of the compat corpus (452 documents, eight option sets) only two outputs change,
both with `exploded-query-objects`: they failed with 1 and 12 errors and now compile.

## Amendment (2026-11-15): what the check cannot read is typed by the values

The check kept an array whose location type the evaluator read as opaque, on the rule that opaque
never counts as an error. In the enum fuzz such arrays did not compile in several shapes, and in
other shapes the evaluator read a type that TypeScript does not:

- a tuple inside a tuple: `FlattenedDeepRequired` maps it to a tuple again, so the `ReadonlyArray`
  helper is the tuple itself (`readonly ["v7", "v7"]`), which `["v7"]` does not fill; the
  evaluator read every tuple as the array of its items;
- a built-in member of an array or a string (`sort`, the method, read as opaque);
- an intersection of an object and an array: `allOf` items that type a property as an object in
  one and as an array in another. `FlattenedDeepRequired` reads the intersected property as an
  array, through `[number]` of every part; the evaluator flattened each part on its own;
- `Omit` of an intersection with a union part, and a large union distributed over `X & unknown`.

The rules:

1. **Opaque is typed by the values.** An array whose location, element or admission of a value
   is opaque is typed by its own values (`untyped`, no warning). The array type is the values the
   location would have to hold, so where the pointer was right the array still holds the same
   values, and where it was not the file now compiles. The `widened` reason keeps its place before
   this one.
2. **Tuples stay tuples** inside `FlattenedDeepRequired`: `T[0]` reads the first element, a
   position past the end of a tuple without a rest element is missing, `T[number]` reads all its
   items. Where every member of a location is an array or a tuple, the values must fill one member
   as a whole (`arrayFit`): every value an item of an array member, or one value per element of a
   tuple, in order. A tuple with optional or rest elements is not read (opaque).
3. **`X & unknown` is `X`**, as TypeScript reads it: an `allOf` item that only describes no longer
   makes the evaluator distribute a large enum over the intersection and give up. An array or a
   tuple keeps its `unknown` part, so rule 4 reads it as opaque: rc.13 typed values arrays under
   `X[] & unknown` by their values, and that output compiles, so it stays (ADR-021).
4. **An intersection with an array part is opaque**: a key that is an array in one part and
   another type in another part (after `declaredFirst`, `unknown` left out), and a property whose
   own type is such an intersection. Parts that are all arrays read as their elements. A part
   that is only partly an array (`X | Y[]`) does not make the property an array, so without a part
   that is all arrays the parts are read one by one, as TypeScript reads them.

Changes from rc.13: arrays at these locations, which did not compile, are typed by their values.
An array whose location the check now reads (`X & unknown`) keeps its pointer. Measured: the
literal and enum fuzz (600 documents each, seven option sets) gives no tsc error in a values
array; rc.13 gave 63 and 46 lines on the first 200. The compat corpus (1806 documents, ten
option sets, against rc.13) gives the same values arrays in every document.

## Amendment (2026-12-30): properties that make an intersection `never`, and other paths' items

With `--path-params-as-types` the URL `/pets/{kind}/toys` also matches the template of
`/pets/{id}` (ADR-028), so its type is the intersection of both path items. Where one item has
`delete` and the other `delete?: never`, TypeScript reduces that intersection to `never`, and
`FlattenedDeepRequired<paths>["/pets/{kind}/toys"]["get"]` does not compile (TS2339). The evaluator
compared properties of unit types only (`"a"` with `"b"`), so it read the location part by part and
kept it.

1. **The rule is TypeScript's** (`isNeverReducedProperty`, in `never-properties.ts`): a property that
   one object requires makes the intersection `never` when one of its types has unit values only
   (`?: never` is `undefined`, `boolean` is `true | false`) and none of them fits every other type.
   `undefined` and `null` fit no object; a literal does, since TypeScript keeps `"a" & { x: 1 }`. A
   property that is `never` itself does not reduce its object. A test compares the answer with the
   compiler for each pair of 16 property types, optional and required.
2. **Another path's item is no contradiction of the document.** Values that the intersection
   excludes are read again in the path's own members of `paths` (`own-path.ts`). Only when those
   exclude them too is it `ENUM_VALUES_EXCLUDED`; else the array is typed by its values without a
   warning. Before, two overlapping paths with different enums for one query parameter gave a false
   warning. An evaluator of the path's own members does it, and all of them share the other types
   and their member indexes, so the check grows with the arrays
   (`test/growth/enum-values-paths.test.ts`).

The evaluator also tells which `$ref` pointers read `never` (ADR-026, amendment of 2026-11-15). A
`$ref` into such a path was typed in place before too, by the shape model, so its output stays; a
pointer that only the evaluator reads follows the same rule.
