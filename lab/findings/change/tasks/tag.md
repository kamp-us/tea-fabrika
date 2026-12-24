**Tags.** A note can have a tag.

- The input `save` takes an optional `tag`, a text: `{ text, tag? }`. The note keeps it.
- The input `find` takes an optional `tag` too: `{ text, tag? }`. With a tag, `found` lists only the active notes that
  hold the text and have exactly that tag. Without one, it works as today.
- In `found`, each note that has a tag shows it as `tag`.
- A note saved without a tag has none, and so has every note that people saved before this change.
