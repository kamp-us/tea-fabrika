# How to commit the editor's schema and the settings reference

`SettingGroup.jsonSchema` writes the JSON Schema an editor checks a configuration file against, and
`SettingGroup.reference` writes the Markdown page people read. Both are made from the declarations alone, so a test can
check a committed copy against them.

## Write both

```ts
import { SettingGroup } from "@kalfa/config";

const schema = SettingGroup.jsonSchema(Demo, "repo"); // the schema of .demo/demo.toml
const userSchema = SettingGroup.jsonSchema(Demo, "user"); // the schema of ~/.demo/demo.toml
const page = SettingGroup.reference(Demo); // one section per setting
```

- Each schema holds only the settings that file may set, each with its description and default. The repo's also holds
  `<app>-version`. A key no setting names is refused.
- The text is two-space JSON with one final line break, and the same for a group with its settings in another order, so
  it can be committed as is.
- The reference has one section per setting: its description, its files, its variable and flag, its default, and
  whether a change applies live or at a restart.

## Check the committed copies in a test

```ts
import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

it("the committed schema and reference match the declarations", () => {
  expect(readFileSync(".demo/demo.schema.json", "utf8")).toBe(
    SettingGroup.jsonSchema(Demo, "repo"),
  );
  expect(readFileSync("docs/settings.md", "utf8")).toBe(SettingGroup.reference(Demo));
});
```

The file names are yours to pick.

## When several packages share the file

Every package of an app keeps its settings in the one `.<app>/<app>.toml`. One group's schema refuses the other
packages' keys, so for a shared file commit the joined schema the [`config` command](mount-the-config-command.md)
prints with `schema`: an editor then marks only a key no package owns.

## When `jsonSchema` throws

`jsonSchema` throws for a setting whose schema JSON Schema cannot hold exactly, so the editor never checks a looser rule
than the start does.

- Write a check as a pattern or a bound, as `Schema.isPattern` or `Schema.isBetween`. A bare `Schema.makeFilter` has no
  JSON Schema form.
- A check given its own `toJsonSchema` is refused too, since nothing checks that it says what the check does.
- For a rule none of Effect's checks says, use `JsonSchema.rule(type, form, { expected })` from
  `@kalfa/config/JsonSchema`. The start runs `form` with ajv, and the editor's schema holds the same `form`.
- To bound a text's length, use `Schema.isMaxCodePoints`. Effect's length checks count UTF-16 units, and JSON Schema
  counts code points.

```ts
import * as JsonSchema from "@kalfa/config/JsonSchema";
import { Schema } from "effect";

const Jobs = Schema.Record(Schema.String, Schema.Boolean).check(
  JsonSchema.rule("object", { minProperties: 1 }, { expected: "at least one job" }),
);
```
