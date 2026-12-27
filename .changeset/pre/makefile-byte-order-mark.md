---
"openapi-typesafe-migrate": patch
---

A Makefile or an included file that starts with a UTF-8 byte order mark (as some Windows editors
save it) is now read as make reads it, without the mark, and the mark is kept in the written
file. Before, a variable set on the first line of such a file was not seen, so `GEN := docker
compose` in a `.env` with a mark could leave the old value in place and get `-it` renamed for a
program that is not the generator.
