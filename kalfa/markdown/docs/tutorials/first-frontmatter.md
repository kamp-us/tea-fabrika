# Read your first frontmatter

In this tutorial we will read the data at the top of a small note. We will cut the note in two, read its data
against a schema, see what happens when the data is wrong, and then change one value while the rest of the note stays
exactly as it was.

You need Node 26 or later and npm.

## Set up a project

Make a folder, give it a module package and install the package with its peer, `effect`:

```sh
mkdir tea-notes
cd tea-notes
npm init -y
npm pkg set type=module
npm install @kalfa/markdown effect
```

Until the package is on npm, install the archive instead, as the [README](../../README.md#install) shows. Node 26 runs a TypeScript file as it is, so we need no build step.

## Cut the note in two

Our note has a frontmatter block between two `---` lines, then some text. Make a file `note.ts` and write:

```ts
import * as Frontmatter from "@kalfa/markdown/Frontmatter";
import { Effect, Schema } from "effect";

const note = "---\ntitle: Tea notes   # for the shelf\ntags: [green, black]\n---\nSteep for three minutes.\n";

console.log(Frontmatter.split(note));
```

Run it:

```sh
node note.ts
```

It prints the two halves:

```text
{
  frontmatter: {
    _id: 'Option',
    _tag: 'Some',
    value: 'title: Tea notes   # for the shelf\ntags: [green, black]\n'
  },
  body: 'Steep for three minutes.\n'
}
```

The frontmatter is still YAML text. The body is everything after the second `---`, byte for byte.

## Read the data

To turn the YAML into data, we say what shape we expect. Replace the `console.log` line with:

```ts
const Note = Schema.Struct({
  title: Schema.String,
  tags: Schema.Array(Schema.String),
});

console.log(Effect.runSync(Frontmatter.read(note, Note)));
```

Run `node note.ts`. You see the data and the body:

```text
{
  data: { title: 'Tea notes', tags: [ 'green', 'black' ] },
  body: 'Steep for three minutes.\n'
}
```

The comment `# for the shelf` is not part of the data. `data` has the type the schema gives, so `data.tags` is a
list of strings to TypeScript too.

## See a refusal

Now a note whose title is a number. Add these lines at the end of the file:

```ts
const wrong = "---\ntitle: 7\ntags: []\n---\n";

const refusal = Frontmatter.read(wrong, Note).pipe(
  Effect.catchTag("BadFrontmatter", (error) => Effect.succeed(`${error.reason}: ${error.message}`)),
);

console.log(Effect.runSync(refusal));
```

Run `node note.ts`. After the data, you see:

```text
schema: Expected string at ["title"]
```

`read` failed with a `BadFrontmatter` error. Its reason is `schema`: the YAML was fine, but our schema refused it, and
the message names the field.

## Set a value

Last, we add a tag. Add these lines at the end of the file:

```ts
const edited = Effect.runSync(Frontmatter.set(note, { tags: ["green", "black", "white"] }, Note));

console.log(edited);
```

Run `node note.ts`. The last thing it prints is the whole note, changed:

```text
---
title: Tea notes   # for the shelf
tags: [green, black, white]
---
Steep for three minutes.
```

Only the tags changed. The title line kept its spacing and its comment, and the list stayed on one line, the way it
was written.

## What we did

We cut a note into frontmatter and body with `split`, read its data against a schema with `read`, saw a schema refuse
wrong data, and changed one value with `set` while every other byte stayed the same.

Next:

- [Read the data on top of a comment](../how-to/read-data-on-a-comment.md), for text that may have no frontmatter.
- [Set a value and keep the rest](../how-to/set-a-value.md), for what `set` can and cannot change.
- [About one reading](../explanation/about-one-reading.md), for why `read` and `write` agree.
