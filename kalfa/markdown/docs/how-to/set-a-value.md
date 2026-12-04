# How to set a value and keep the rest

Use this to change a few values in a file a person also edits. `set` replaces only the text of the values that change,
so comments, spacing, key order, quoting style and the body stay the same bytes.

## Set one value

Pass the file's text, the values to set and the file's schema. `values` holds only the keys you change, as typed data.

```ts
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import { Effect, Schema } from "effect";

const Ticket = Schema.Struct({
  number: Schema.Int,
  status: Schema.Literals(["proposed", "accepted"]),
  owner: Schema.optional(Schema.String),
});

const file = "---\nnumber: 87\nstatus: proposed   # waits for a yes\n---\n# A title\n";

const accepted = Frontmatter.set(file, { status: "accepted" }, Ticket);
// Effect<"---\nnumber: 87\nstatus: accepted   # waits for a yes\n---\n# A title\n", NoFrontmatter | BadFrontmatter>
```

The new value is written the way `write` writes it. A list or map on its key's line stays on that line (`[a, b]`).

## Add a key the file lacks

A key the file does not have yet goes on a new line at the end of the frontmatter, at the column of the first key:

```ts
const owned = Frontmatter.set(file, { owner: "ada" }, Ticket);
// Effect<"---\nnumber: 87\nstatus: proposed   # waits for a yes\nowner: ada\n---\n# A title\n", ...>
```

## Know what `set` will not do

- **Remove a key.** `values` never holds `undefined`. To drop a key, read the file and [write](./write-a-file.md) it
  again.
- **Set a key below the top level.** Set the whole value of its top-level key instead.
- **Fix a file the schema refuses.** The file must pass the schema first, or `set` fails with reason `schema`. Use
  `write` to replace the frontmatter whole.
- **Change data it was not asked to.** If the edit would change another key, as when the old value holds an anchor
  (`&x`) that another key uses (`*x`), `set` fails with reason `edit` and gives no text.

When the values change nothing, `set` gives the text back as it came.

## Write the result

`set` reads no file and writes none. Read the file's text yourself, pass it in, and write the text that comes back.

See [`set`](../reference/Frontmatter.md#set) in the reference, and [about keeping bytes](../explanation/about-keeping-bytes.md)
for why it works on text.
