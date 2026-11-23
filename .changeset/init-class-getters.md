---
"openapi-typesafe-react-query": patch
---

An init given as a class instance with getters (`get params()`, `get headers()`) is sent and keyed
by `useQuery`, `useSuspenseQuery`, `queryOptions` and `useMutation`, as the fetch client and the
pages of `useInfiniteQuery` read it. These hooks copied the init by a spread, which drops the
getters of a class, so `useQuery` sent no `params` of such an init and the key held none.
