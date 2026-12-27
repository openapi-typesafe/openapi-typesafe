---
"openapi-typesafe-migrate": patch
---

Give a step for the recipe arguments of a just call only when the called recipe passes them to
the generator (or to just again): a call such as `just lint "$target"`, whose generator line
pastes nothing, no longer gets a false step.
