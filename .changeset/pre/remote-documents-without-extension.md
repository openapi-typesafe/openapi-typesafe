---
"openapi-typesafe": patch
---

More `$ref`s to other documents load:

- a remote document served as `text/plain` whose URL has a query after the extension
  (`pet.yaml?token=…`) or no known extension (`/schemas/pet`, `/schemas/v1.0`); it failed with
  `Expected SchemaObject, received string`. A URL that ends in `.md`, `.txt` or `.html` stays text;
- a `file:` URL (`file:pet.yaml`), and an `http` URL written as `HTTP://…` or without `//`. They
  were read as odd local paths.

A remote request whose connection closes before any response is sent once more.
