# `JsonSchema`

```ts
import * as JsonSchema from "@kalfa/config/JsonSchema";
```

Only `rule` and its two types are meant for outside use. `make` and `format` serve the older `Files` module.

## `rule(type, form, annotations)`

```ts
rule<T>(type: JsonSchema.Type, form: JsonSchema, annotations: RuleAnnotations): SchemaAST.Filter<T>
```

A check written as JSON Schema. The start runs `form` with ajv, and the editor's JSON Schema holds the same `form`, so
both take exactly the same values. Pass it to a schema's `.check(...)`.

| Argument      | Is                                                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `type`        | The JSON type of the node the check sits on.                                                                                                                       |
| `form`        | The JSON Schema keywords of the rule, as `{ minProperties: 1 }`.                                                                                                   |
| `annotations` | Effect's filter annotations, with `expected` required: what the rule wants, which an `invalid` message names. `toJsonSchema` and `representation` cannot be given. |

- The form is compiled when the rule is made, so a form ajv refuses throws at import.
- A form that holds `$ref`, `$dynamicRef`, `$id`, `$anchor` or `$defs`, at any depth, throws when the rule is made.
- `SettingGroup.jsonSchema` refuses a rule on a node of another type, and a rule on a node that holds an encoding, since
  the rule reads the decoded value and the editor reads the file's text.

## Types

| Type              | Is                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `Type`            | `"string" \| "number" \| "array" \| "object"`.                                                   |
| `RuleAnnotations` | Effect's filter annotations, with `expected: string`, and no `toJsonSchema` or `representation`. |
