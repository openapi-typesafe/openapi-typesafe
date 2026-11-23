---
"openapi-typesafe-fetch": patch
---

`ErrorResponseJSON` and `SuccessResponseJSON` of an operation whose status is optional (`404?:`,
`Partial<Record<…>>`) or typed `X | undefined` give its JSON body alone, as for a required
status; the error also had `string` from the status's text media types. `OKStatusUnion` leaves out
the `undefined` of such a status, and `FirstErrorStatus` finds an optional error status instead of
skipping it. `OKStatusUnion` of a type parameter gives the Response Objects of its constraint, so
generic code can read `.content`, and a union of maps now gives each map's success responses
instead of `never`, as `FirstErrorStatus` does.
