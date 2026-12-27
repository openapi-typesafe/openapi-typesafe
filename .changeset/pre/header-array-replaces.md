---
"openapi-typesafe-fetch": patch
---

A request header given as an array now replaces the client's header of that name, as a string does:
client `Accept: "application/json"` and request `Accept: ["text/csv"]` send `text/csv`. Before, the
array was added to the client's value and `application/json, text/csv` was sent. This holds in every
form (a record, pairs, a `Map`, `map.entries()`). An empty array still sends nothing and keeps the
client's header, as before; only `null` removes it. openapi-fetch added an array to the client's
value; to send both, list both in the request.
