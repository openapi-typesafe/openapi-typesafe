---
"openapi-typesafe-fetch": patch
---

Headers are read by what they are: anything iterable by its `[name, value]` pairs and any other
object as a record. An object with a `get` method was read as a `Headers` object, so a
`URLSearchParams` that repeats a name sent only its last value, an iterable class of pairs without
`entries()` threw, and a `Map` with a lower case `content-type` given to `defaultBodySerializer`
was not seen as a form. `Headers` objects send what they sent, and both values of a repeated
`set-cookie` are kept.
