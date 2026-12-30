---
"openapi-typesafe": patch
---

`--enum` works for schemas and properties whose names have no Latin letters: `状態` gives
`export enum 状態`, `статус заказа` gives `СтатусЗаказа`, and a name without any letter gives its code
points (`🐱` is `U1F431`). Before, the whole document failed with `ENUM_NAME_EMPTY`, as in
openapi-typescript 7.13. Names with a Latin letter or a digit stay as they are.
