# How to keep a date in frontmatter

Use this when a field is a `Date`, or any type whose encoded form is not JSON. `read`, `write` and `set` work only on
data that encodes to a JSON object, so give them the schema's JSON codec.

## Pass the JSON codec

`Schema.toCodecJson` turns a schema into one whose encoded side is JSON. For a `Date`, that is its ISO text.

```ts
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import { Effect, Schema } from "effect";

const Task = Schema.toCodecJson(Schema.Struct({ due: Schema.Date }));

const written = Frontmatter.write(
  { data: { due: new Date("2026-12-01T00:00:00Z") }, body: "" },
  Task,
);
// Result.succeed("---\ndue: 2026-12-01T00:00:00.000Z\n---\n")

const due = Frontmatter.read("---\ndue: 2026-12-01T00:00:00.000Z\n---\n", Task).pipe(
  Effect.map(({ data }) => data.due),
);
// Effect<Date, NoFrontmatter | BadFrontmatter>
```

Passed the plain `Schema.Struct({ due: Schema.Date })`, `write` fails with reason `value`: `Expected JSON value at
["due"]`.

## Know that YAML dates stay text

The package reads no YAML date type. `due: 2026-12-01` in a file is the text `"2026-12-01"`, and the codec above
decodes it. A YAML tag that would make a `Date` (`!!timestamp`) is refused with reason `value`.

See [the reading](../reference/Frontmatter.md#the-reading) in the reference.
