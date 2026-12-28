---
"openapi-typesafe-migrate": patch
---

Fewer needless steps about callers' words. A word the tool cannot see now gets a step only where
it could be an old flag of the generator: not as the spec or the value of `-o`, not when its
literal start can begin no old flag (`"specs/$1.yaml"`), and not in a command whose program is
only known at run time (`"$PROTOC"`, `$(MAKE)`). In Markdown, only code spans, fenced blocks and
`$` prompts are read as commands. A function can now pass up to 16 positional words by place
(`"${10}"`) and keep its renames.
