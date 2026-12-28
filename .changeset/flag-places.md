---
"openapi-typesafe-migrate": patch
---

Fewer needless steps about callers' words. A word the tool cannot see now gets a step only where
it could be an old flag of the generator: not as the spec or the value of `-o`, not when its
literal start can begin no old flag (`"specs/$1.yaml"`), and not in a command whose program is
only known at run time (`"$PROTOC"`, `$(MAKE)`). In Markdown, only code spans, fenced blocks and
`$` prompts are read as commands. A function can now pass up to 16 positional words by place
(`"${10}"`) and keep its renames.

A run in a JavaScript, Python, Groovy or JSON string now reads `\"-it\"` as the old flag `-it`, so
the name is kept with a step instead of renamed silently; a string with another escape gets a
step. A commented-out run is no caller, a copy of a parameter (`s="$1"`) is read as the
parameter itself, and a file with many `v="$1"; shift` lines is read in linear time.
