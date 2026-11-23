---
"openapi-typesafe-react-query": patch
---

Every page of `useInfiniteQuery` sends the parameters that `useQuery` sends for the same init.
`params` given as a class with `get path()` or `get header()`, or a query object that inherits its
members, lost them on every page (`/items/%7Bid%7D?cursor=1`, no header). The page param goes in a
new query object, so the one you passed is not changed.
