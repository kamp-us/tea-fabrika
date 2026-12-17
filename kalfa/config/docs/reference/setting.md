# `Setting`

```ts
import { Setting } from "@kalfa/config";
```

Declares one setting: its name, its schema, and in a pipe its default, description, file scope and marks.

## Constructors

### `make(name, schema)`

```ts
make<const N extends string, C extends Schema.Codec<any, unknown>>(name: N, schema: PlainSchema<C>): Setting<N, C["Type"]>
```

Starts a setting. It has no default, no description, both files for its scope and no marks, so it is a required restart
setting until a combinator says otherwise. A schema whose value is not plain data does not compile.

## Combinators

Each combinator answers a new setting and leaves the one it was given unchanged. Order in a pipe does not matter.

| Combinator              | Does                                                                                                                                                                                                                                                                                                       | Type change   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `withDefault(value)`    | The value when no source gives one. A value of the wrong type does not compile.                                                                                                                                                                                                                            | none          |
| `withDescription(text)` | The sentence a person reads. A group refuses a setting without one.                                                                                                                                                                                                                                        | none          |
| `files(files)`          | The files that may set it, `["repo"]`, `["user"]` or both. Both by default.                                                                                                                                                                                                                                | none          |
| `fileOnly`              | Only a file may set it: no flag, and a variable that names it stops the start with `scope`.                                                                                                                                                                                                                | `F` to `true` |
| `live`                  | A running program sees a new value without a restart. The group gives a `Live`.                                                                                                                                                                                                                            | `L` to `true` |
| `joined`                | A list takes every repo file's list, and the user file's, put together, not the nearest file's alone. Only a setting whose value is a list compiles.                                                                                                                                                       | none          |
| `relative(rebase)`      | A value in a repo file is written from that file's folder, and `rebase(value, folder)` counts it from the repo's root. The folder ends in `/` (`fabrikalfa/app/`, or an empty text at the root). A flag, a variable and the user file set the value as written. A wrong type of `rebase` does not compile. | none          |

`fileOnly` and `live` each apply once: a second use does not compile.

## Schemas

### `DurationText`

A length of time above zero, as text, such as `"10 seconds"` or `"1.5 hours"`: a number above zero, white space and a
unit, `nanos`, `micros`, `millis`, `seconds`, `minutes`, `hours`, `days` or `weeks`, singular or plural.

- Nanos take a whole number.
- A fraction has at most three places.
- A number has a whole part of at most 15 digits.

Every text it takes, `Schema.DurationFromString` reads as finite and above zero. It is one pattern, so
`SettingGroup.jsonSchema` writes it exactly.

## Types

| Type                  | Is                                                                                                                                                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Setting<N, A, L, F>` | One setting named `N` with a value of type `A`, live when `L` is `true`, file-only when `F` is `true`. Fields: `name`, `schema`, `default` (an `Option`), `description` (empty until given), `files`, `live`, `fileOnly`, `joined`, `relative` (an `Option` of the rebase). |
| `Any`                 | Any setting.                                                                                                                                                                                                                                                                |
| `Type<S>`             | The value type of setting `S`.                                                                                                                                                                                                                                              |
| `File`                | `"repo" \| "user"`.                                                                                                                                                                                                                                                         |
| `Files`               | A non-empty list of `File`.                                                                                                                                                                                                                                                 |
| `NotPlain<T>`         | The parts of `T` that are not plain data, or `never`.                                                                                                                                                                                                                       |
| `NotPlainData<A>`     | The type the compiler names when a schema's value is not plain data.                                                                                                                                                                                                        |
| `PlainSchema<C>`      | `C` when its value is plain data, else a type no schema meets.                                                                                                                                                                                                              |

Plain data is text, numbers, booleans, and arrays and records of those, branded or not. A `Date`, a `Duration`, a
`Map`, a class instance, `null` and `undefined` are not. A record type written as an `interface` with no index signature
is refused too, since the type cannot tell it from a class: write it as a `type`.
