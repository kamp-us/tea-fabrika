# How to read the data on top of a comment

Use this when a comment, an issue body or any other text you fetched may start with a frontmatter block, and you want
that data typed. A text with no block is normal here, not an error.

## Say what the data holds

Write a schema for the keys you read. Keys the schema does not name are dropped, so a comment can carry more data than
you use.

```ts
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import { Effect, Option, Schema } from "effect";

const Decision = Schema.Struct({
  status: Schema.Literals(["proposed", "accepted"]),
  summary: Schema.String,
});
```

## Read it, with no block as no data

`read` fails with `NoFrontmatter` when the text has no block. Turn that one failure into `Option.none()`:

```ts
const dataOnTop = (comment: string) =>
  Frontmatter.read(comment, Decision).pipe(
    Effect.map(({ data }) => Option.some(data)),
    Effect.catchTag("NoFrontmatter", () => Effect.succeedNone),
  );
// (comment: string) => Effect<Option<{ status: "proposed" | "accepted"; summary: string }>, BadFrontmatter>
```

`read` also gives `body`, the comment's text below the block, byte for byte. Keep it from the same call when you need
it.

```ts
const decided = dataOnTop(
  "---\r\nstatus: accepted\r\nsummary: Ship it\r\n---\r\nWe agreed today.\r\n",
);
// Option.some({ status: "accepted", summary: "Ship it" })

const plain = dataOnTop("Just a comment.");
// Option.none()
```

A comment typed in a browser often has `\r\n` line breaks. A fence with a `\r` before its line break still counts, so
pass the text as it came.

## Know which texts have no block

The text has a block only when its very first line is `---` and a later line is `---` too. Each of these reads as
`Option.none()`:

- a blank line, or any text, before the first `---`;
- a first line of `--- ` with a space after it;
- a U+FEFF mark before the first `---`;
- a first `---` with no second one.

## Handle bad data

What is left in the error channel is `BadFrontmatter`. Its `reason` says what went wrong: `syntax` (not YAML),
`value` (YAML, but not a map of keys to JSON values) or `schema` (your schema refused it). `message` is one line and
`line` is the line in the comment when one is known.

```ts
const report = (comment: string) =>
  dataOnTop(comment).pipe(
    Effect.catchTag("BadFrontmatter", (error) =>
      Effect.logWarning(
        `data on top refused (${error.reason}, line ${error.line ?? "?"}): ${error.message}`,
      ).pipe(Effect.as(Option.none())),
    ),
  );
// (comment: string) => Effect<Option<{ ... }>>
```

For `status: done`, the warning is `data on top refused (schema, line ?): Expected "proposed" | "accepted" at
["status"]`. A schema refusal has no line; the message names the field.

See [`read`](../reference/Frontmatter.md#read) and [`BadFrontmatter`](../reference/Frontmatter.md#badfrontmatter)
in the reference.
