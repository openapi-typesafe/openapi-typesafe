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
   separators and a separator is any code unit but an ASCII letter or digit;
4. has a word that starts with the part of a template text after its last separator;
5. has a word that ends with the part of a template text before its first separator.

The keys are indexed once: sorted lists of first texts, of reversed last texts, of words after
a separator and of reversed words before one, and a map of inner words. For a template, the
index finds the keys of each condition with a binary search or a map read, and only the
shortest of these lists is read. The conditions are exact (no key the checker matches is left
out), which a property test against `isAssignableToTemplate` and the corpus scan confirm.

The growth guards in `test/growth/path-key-overlaps.test.ts` count, at two sizes, the reads of
the key shapes, the candidates per template and the reads `coveringTemplateKeys` makes of the
checked keys, for ten key shapes that a scan of every key makes quadratic.

## The bound

For `n` keys, building the index takes `O(w log w)` for `w` words and texts. Each template then
costs a few binary searches plus one pass over its shortest list. The work is quadratic only
when many templates share their first text, their last text, every inner word and every word
start and end: the texts in which they differ hold no separator. Measured with
`--path-params-as-types`, user time, 12,000 paths (`residual-doc.mjs` and `word-doc.mjs` of the
round 4 review):

| Shape | Example | fork | origin/main | this decision |
|---|---|---|---|---|
| dot | `/files/{name}.v<i>.{ext}` | 2.2 s | 27.4 s | 2.8 s |
| mid | `/a/{x}-v<i>-{y}` | 2.4 s | 32.3 s | 2.5 s |
| odata | `/e/{id}/f(k={a},v<i>={b})` | 3.1 s | 34.4 s | 3.1 s |
| head | `/a/{x}v<i>-{y}` | 2.2 s | 21.5 s | 2.0 s |
| word | `/a/{x}v<i>{y}` | 2.0 s | 20.2 s | 23.6 s |

The `word` shape is the one left: templates that differ only inside a text with no separator,
written between two placeholders. Of the 1,806 corpus documents one path has such a text
(`{windowDay}F{windowStartTime}` in VTEX Logistics), and no document has many templates that
differ only there; path segments of real APIs are split by `/`, `-`, `.`, `(`, `=` or `,`.

## Alternatives

| Option | Pros | Cons |
|---|---|---|
| Word index (chosen) | Exact; a few sorted lists; linear on every real document measured | The `word` shape stays quadratic |
| A substring index (n-grams or a suffix array) of every key text | Also closes the `word` shape | Many times the memory and build time of the word lists on every document, for a shape no document has |
| Drop the overlap check | No cost | Output that TypeScript rejects (TS2411, TS2413), against ADR-028 |

## Consequences

A document with thousands of templates of the `word` shape generates about ten times slower than
with the fork, as origin/main did. The fork has no overlap check at all, so the cost is ours.

## Review trigger

A report of a document whose `--path-params-as-types` generation is slow in the overlap check,
or a corpus document of the `word` shape. A substring index for the texts without a separator
is then the next step, and the growth guards gain the `word` shape.
