# How to write a file with frontmatter

Use this to make a whole file from data and a body: a new file, or one whose frontmatter you want written fresh. To
change a few values in a file that exists and keep the rest of its text, [set them](./set-a-value.md) instead.

## Write it

`write` is a plain function. It answers a `Result`, because a schema can refuse data its type allows.

```ts
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import { Result, Schema } from "effect";

const Entry = Schema.Struct({
  id: Schema.String,
  status: Schema.String,
  count: Schema.Int,
});

const text = Frontmatter.write(
  { data: { id: "0146", status: "yes", count: 3 }, body: "# Entry\n" },
  Entry,
);
// Result.succeed('---\nid: "0146"\nstatus: yes\ncount: 3\n---\n# Entry\n')
```

- `id` is quoted, because `0146` without quotes would read back as the number 146. `yes` needs no quotes: it is text
  in the YAML version this package reads.
- The body is written byte for byte after the second `---`. Start it with whatever line you want first.
- `read` of the text gives back the same data and body.

## Handle a refusal

A refused value gives no text. Match on the `Result`:

```ts
const refused = Frontmatter.write(
  { data: { id: "0147", status: "no", count: 1.5 }, body: "" },
  Entry,
);

const message = Result.match(refused, {
  onSuccess: () => "written",
  onFailure: (error) => `${error.reason}: ${error.message}`,
});
// "schema: Expected an integer at [\"count\"]"
```

The reason is `schema` when your schema refused the data, and `value` when the encoded data is not JSON. For a value
that is not JSON, such as a `Date`, see [keep a date in frontmatter](./keep-a-date.md).

See [`write`](../reference/Frontmatter.md#write) in the reference.
