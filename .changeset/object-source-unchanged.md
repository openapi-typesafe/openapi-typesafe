---
"openapi-typesafe": patch
---

`openapiTS(object)` no longer changes the object it is given, and works with a frozen one. With a
`discriminator` in the document, openapi-typescript 7.13 wrote `enum`, `required` and `allOf` members
into the schemas of the object, so a second call with the same object (a dev server, a watch script)
gave other types. Callbacks (`transform`, `postTransform`, `transformProperty`) now get the nodes of a
copy, which are equal to yours but not the same objects.
