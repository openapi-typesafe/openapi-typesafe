---
"openapi-typesafe-migrate": patch
---

A Makefile directive word continued on the next line (`-include\` then the file, `override\`,
`define\`, `ifeq\`) or followed by a vertical tab or form feed is read as make reads it. Before,
such a line could be read as plain text, and the values or the files it sets were missed.
