# ADR-047: The cost of the `--path-params-as-types` overlap check

- Status: Accepted
- Date: 2026-11-23

## Context

ADR-028 added a check that the fork (openapi-typescript 7.13.0) does not have: with
`--path-params-as-types`, a template key that covers another key where TypeScript rejects that
key's type moves to an object of its own. Checking every template against every key is
quadratic: Microsoft Graph beta and synthetic documents of 12,000 paths took minutes. The 1.0
gate asks that generation is at least as fast as the fork, so the check must not be quadratic
on real documents, and the shapes where it still is must be written down.

## Decision

`candidateKeys` (`path-key-candidates.ts`) gives each template only the keys that pass necessary
conditions of the TypeScript checker's own matching. Every text of a template lies inside one
text of the covered key type, never across a placeholder, so a covered key type:

1. has a first text that starts with the template's first text;
2. has a last text that ends with the template's last text;
3. has each inner word of the template as an inner word, where a word is a part between two
   separators and a separator is an ASCII code unit that is no letter or digit (every other code
   unit, letters of other scripts among them, is part of a word);
4. has a word that starts with the part of a template text after its last separator;
5. has a word that ends with the part of a template text before its first separator.

The keys are indexed once: sorted lists of first texts, of reversed last texts, of words after
a separator and of reversed words before one, and a map of inner words. For a template, the
index finds the keys of each condition with a binary search or a map read, and only the
shortest of these lists is read. The conditions are exact (no key the checker matches is left
out), which a property test against `isAssignableToTemplate` and the corpus scan confirm.

The growth tests in `test/growth/paths.test.ts` generate a document of N, 2N and 4N template
keys of each of twelve key shapes that a scan of every key makes quadratic, through the entry
point under `--path-params-as-types`, and count the blocks of the sources each run executes
(ADR-021 rule 4): the walk over the candidates, the candidates themselves and the overlap check
all grow linearly. `test/application/transform/document/path-key-shapes.test.ts` checks the
candidates and covering keys each shape gives.

## The bound

For `n` keys, building the index takes `O(w log w)` for `w` words and texts. Each template then
costs a few binary searches plus one pass over its shortest list, so the whole check costs the
sum, over the templates, of their shortest lists. A list holds the keys that share the
template's first text, last text, an inner word, or a word start or end. A key is in the
prefix list of a template only when that template's text is a prefix of one of the key's texts
or words, so a key is in at most as many different lists as its texts and words have code
units: templates told apart by a number, such as `v5` and `v50`, share some lists, and the sum
stays `O(n log n)` for numbered paths.

The sum is quadratic in exactly one class of documents: many templates whose differing middle
text (a text with a placeholder on each side) lies in no non-empty word. That text is either
one without a separator, such as `/a/{x}v<i>{y}`, or one whose differing part is made only of
separators, such as `/a/{x}-{y}`, `/a/{x}.{y}` and `/a/{x}.~$!{y}`. Such a text is no first or
last text, and its inner words, word starts and word ends are empty or shared, so every list of
these templates holds all of them. (Templates that differ only in the types of their
placeholders also share their lists, but a template has at most two types per placeholder.)

Measured with `--path-params-as-types`, user time, one batch, 12,000 paths of each shape as
`scripts/bench/overlap-shapes.mjs` writes them:

| Shape | Example | fork 7.13.0 | 1.0.0-rc.16 | this decision |
|---|---|---|---|---|
| dot | `/files/{name}.v<i>.{ext}` | 3.6 s | 39.3 s | 3.7 s |
| mid | `/a/{x}-v<i>-{y}` | 3.6 s | 35.4 s | 3.7 s |
| odata | `/e/{id}/f(k={a},v<i>={b})` | 4.2 s | 53.9 s | 4.4 s |
| head | `/a/{x}v<i>-{y}` | 3.7 s | 35.4 s | 3.7 s |
| tail | `/a/{x}-v<i>{y}` | 3.7 s | 35.4 s | 4.1 s |
| cyrillic | `/a/{x}/<i in Cyrillic letters>/{y}` | 3.7 s | 36.0 s | 3.8 s |
| word | `/a/{x}v<i>{y}` | 3.6 s | 35.6 s | 38.6 s |
| seps | `/a/{x}<separators i>{y}` | 3.2 s | 31.7 s | 29.9 s |

The machine was busy during this batch; compare the columns, not the seconds. The `seps` row
comes from a later batch. The output of 1.0.0-rc.16 and this decision is the same for every
shape.

The `word` and `seps` shapes are the quadratic ones. Of the 1,806 corpus documents one path has
such a text (`{windowDay}F{windowStartTime}` in VTEX Logistics), and no document has many
templates that differ only there; at most 12 paths of one document (TomTom Search) have a run of
separators between two placeholders. Path segments of real APIs are split by `/`, `-`, `.`, `(`,
`=` or `,` around words.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| Word index (chosen) | Exact; a few sorted lists; linear on every real document measured | The `word` and `seps` shapes stay quadratic |
| A substring index (n-grams or a suffix array) of every key text | Also closes the `word` and `seps` shapes | Many times the memory and build time of the word lists on every document, for shapes no document has many of |
| Drop the overlap check | No cost | Output that TypeScript rejects (TS2411, TS2413), against ADR-028 |

## Consequences

A document with thousands of templates of the `word` or `seps` shape generates about ten times
slower than with the fork, as 1.0.0-rc.16 did. The fork has no overlap check at all, so the cost
is ours.

## Review trigger

A report of a document whose `--path-params-as-types` generation is slow in the overlap check,
or a corpus document of the `word` or `seps` shape. A substring index for those middle texts is
then the next step, and the growth guards gain both shapes.
