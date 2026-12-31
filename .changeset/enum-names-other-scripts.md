---
"openapi-typesafe": patch
---

`--enum` works for schemas and properties whose names have no Latin letters: `状態` gives
`export enum 状態`, `статус заказа` gives `СтатусЗаказа`, and a name without any letter gives its code
points (`🐱` is `U1F431`). Before, the whole document failed with `ENUM_NAME_EMPTY`, as in
openapi-typescript 7.13. Names with a Latin letter or a digit stay as they are. One rare name changes:
right after a schema such as `Order状態`, 7.13 gave the last character of the next name (`態`), and the
enum is `状態` now, whatever stands before it. Rename the imports of such an enum.
