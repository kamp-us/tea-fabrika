# Frontmatter

Import: `import * as Frontmatter from "@kalfa/markdown/Frontmatter"`.

Reading and writing the frontmatter of a Markdown file against a schema, with one YAML reading for both directions.
Every call takes text and gives text or data. None reads or writes a file, prints or logs.

## split

```text
split(text: string): Split
```

Cuts a file into its frontmatter and its body.

- A fence line is `---`, with a `\r` before its line break allowed. Nothing else on the line, not even a space.
- The first line must be a fence, and the frontmatter ends at the next fence.
- A first line that is not a fence, or no second fence, means no frontmatter: `frontmatter` is `Option.none()` and
  the whole text is the body.
- The body is kept byte for byte. It is the end of the text, so `text.endsWith(body)` always holds.

```text
split("---\na: 1\n---\nText\n")   // { frontmatter: Option.some("a: 1\n"), body: "Text\n" }
split("# No frontmatter\n")       // { frontmatter: Option.none(), body: "# No frontmatter\n" }
```

## Split

Interface. What `split` gives.

| Field         | Type                     | Meaning                                                         |
| ------------- | ------------------------ | --------------------------------------------------------------- |
| `frontmatter` | `Option<string>`         | The YAML text between the fences, with its last line break.     |
| `body`        | `string`                 | Everything after the closing fence, or the whole text.          |

## read

```text
read<S>(text: string, schema: S): Effect<{ readonly data: S["Type"]; readonly body: string }, NoFrontmatter | BadFrontmatter, S["DecodingServices"]>
```

Reads a file's frontmatter against a schema, and gives it with the body.

- `S` is any schema that decodes (`Schema.ConstraintDecoder<unknown, unknown>`).
- The frontmatter is read by [the reading](#the-reading) and must be a JSON object. The schema runs on it last, so a
  schema made for JSON sees exactly what the file says.
- Keys the schema does not name are dropped from `data`, as Effect's `Schema.Struct` drops them.
- Fails with [`NoFrontmatter`](#nofrontmatter) when `split` finds no frontmatter, and with
  [`BadFrontmatter`](#badfrontmatter) when the frontmatter cannot be read or the schema refuses it.
- Needs the services the schema's decode needs, and no others.
- Runs in one span named `markdown.frontmatter.read`. No text of the file goes in the span.

## write

```text
write<S>(file: { readonly data: S["Type"]; readonly body: string }, schema: S): Result<string, BadFrontmatter>
```

Writes a file: the data as the frontmatter, then the body byte for byte.

- `S` is any schema that encodes (`Schema.ConstraintEncoder<unknown>`). Its encode must need no services.
- A plain function, not an Effect. It answers a `Result`, because a schema can refuse data its type allows (`1.5` is a
  `number`, but not a `Schema.Int`).
- The data is encoded with the schema and must come out as a JSON object. It is written by [the reading](#the-reading).
- The text is `---\n`, the YAML, `---\n`, then the body. Line breaks are `\n`.
- A refused value gives no text: `BadFrontmatter` with reason `schema` when the schema refuses it, `value` when the
  encoded data is not JSON (a `Date`, `NaN`, `undefined`, a bigint).
- `read` of the text with the same schema gives back the data and the body.

```text
write({ data: { number: 87, id: "0146" }, body: "# A title\n" }, Shape)
// Result.succeed('---\nnumber: 87\nid: "0146"\n---\n# A title\n')
```

## set

```text
set<S>(text: string, values: Partial<S["Type"]>, schema: S): Effect<string, NoFrontmatter | BadFrontmatter, S["DecodingServices"] | S["EncodingServices"]>
```

Sets values in a file's frontmatter and keeps every other byte.

- `S` is a schema whose type is an object (`Schema.ConstraintCodec<{ readonly [key: string]: unknown }, ...>`).
- `values` is typed data, as `write` takes it, and holds only the keys to set.
- Reads the file, decodes it with the schema, puts `values` over the data and encodes the result. It compares the
  encoded data before and after, never the text, so a value the schema reads one way and writes another keeps its text
  until the caller changes it.
- Needs the services the schema's decode and encode need.
- Runs in one span named `markdown.frontmatter.set`. No text of the file goes in the span.

What it changes:

- **Only a changed key's value text is replaced.** That text runs from the value's tag or anchor, else its start, to
  its end. A comment after it, the key, the other lines, their spacing and style, the fences and the body stay the
  same bytes. A comment inside a changed block value goes with the old value.
- **A value the file already holds is not touched.** When nothing changes, the text comes back as it came.
- **A new value is written as `write` writes it.** A value on its key's line stays on that line, in flow style with no
  padding inside (`[a, b]`, `{x: 1}`). A value on a later line stays there: a list or map in block style at the old
  value's column, anything else on one line. A list that sat at its key's column keeps that column, and a value of
  another kind goes two past it. A value that was empty (`k:`, `k: # note`) is set right after the `:`. When the old
  text ended with a line break, the new text does too.
- **The line break of every new line is the file's:** `\r\n` when the opening fence is `---\r`.
- **A key the file lacks gets its lines at the end of the frontmatter,** after any last comment, at the column of the
  first key. In a top-level flow map (`{a: 1}`) it goes after the last pair instead.
- **Top-level keys only, and no removal.** A key is never taken out, and a key below the top level is set by setting
  the whole value of its top-level key.

How it fails:

- [`NoFrontmatter`](#nofrontmatter) when the file has none.
- `BadFrontmatter` with the reason `read` gives when `read` would refuse the file. A file the schema refuses cannot be
  fixed with `set`: it fails with `schema`.
- `BadFrontmatter` with reason `schema` when the schema refuses the new data, and `value` when the new data does not
  encode to JSON.
- The edited frontmatter is read again before any text comes back. It must read clean, read as the old data with only
  the set keys changed, and pass the schema. A miss gives no text: `edit` for the first two, `schema` for the third.
  This refuses to set a value that holds an anchor another key uses as an alias, and a new key after a `...` line.
- `BadFrontmatter` with reason `edit` also when a pair has no `:` to set a value after.

## NoFrontmatter

Error class, tagged `NoFrontmatter`, with no fields. The text has no frontmatter: its first line is not a fence, or
no second fence closes the block. `read` and `set` fail with it.

## BadFrontmatter

Error class, tagged `BadFrontmatter`. The frontmatter cannot be read, or the data cannot be written.

| Field     | Type                                        | Meaning                                                          |
| --------- | ------------------------------------------- | ---------------------------------------------------------------- |
| `reason`  | `"syntax" \| "value" \| "schema" \| "edit"` | What went wrong, below.                                          |
| `message` | `string`                                    | One line, with no code frame and no line number in it.           |
| `line`    | `number`, optional                          | The file's line, counted from 1, when one is known.              |
| `cause`   | `unknown`, optional                         | The YAML library's error, or the `SchemaError`.                  |

| `reason` | Meaning                                                                                                                                                                                                                                  |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `syntax` | The frontmatter is not YAML: a tab as indentation, a duplicate key, an unclosed quote, a second document.                                                                                                                                |
| `value`  | It is YAML, but not a JSON object: a top level that is not a map, a tag that makes a `Set` or a `Date`, `.nan` or `.inf` as a value or a key, a key that is a list or null, two keys that give one text. On `write` and `set`, encoded data that is not JSON. |
| `schema` | The caller's schema refused the data. The `cause` is the `SchemaError`, which names the field. No `line`.                                                                                                                               |
| `edit`   | Only `set` gives it: the change cannot be made in this file's text without changing other data, or a pair has no `:` to set a value after. The message names the keys, never their values. No `line`.                                   |

## The reading

One YAML reading serves `read`, `write` and `set`, so what `write` gives, `read` gives back.

- **YAML 1.2, core schema.** Only `true`, `false`, `null`, `~` and plain numbers are typed. `id: 0146` is the number
  146, and `id: "0146"` is the text `0146`, so `write` quotes a text that would read back as another type. `yes`, `on`
  and `2026-11-22` are text. `~` is null. `.nan`, `.inf` and a `Date` are refused.
- **The data is a JSON object.** It is checked with `Schema.JsonObject`. A schema whose encoded side is not JSON (a
  `Date`, a bigint) is passed as `Schema.toCodecJson(itsSchema)`.
- **An empty block is the empty map.** `---\n---\n` reads as `{}`, and `{}` is written that way.
- **A text with a line break, or that starts with U+FEFF, is written double-quoted.** Plain YAML would write some of
  them as a block scalar, and a reader would give them back changed.
- **One value per line.** No folding, and no `&a1` anchors.
- **Nothing is printed.** A warning from the YAML library is an error here.
