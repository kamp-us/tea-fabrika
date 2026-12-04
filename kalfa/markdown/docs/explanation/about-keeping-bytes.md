# About keeping bytes

`set` changes some values in a file and leaves every other byte as it was. This page is about why it edits text
instead of writing the frontmatter again, and why it checks its own work.

## Files that people also edit

A frontmatter block in a file people keep is not only data. It has comments that say why a value is what it is. Its
keys are in an order someone chose. A list may sit on one line because it is short, or on several because it is long.
A program that reads the data, changes one value and writes the whole block again throws all of that away. The diff
shows every line changed, and the comments are gone.

So `set` works on the text. It finds the text of each value that changes and replaces only that. The key, the comment
after it, the other lines and the body stay the same bytes. A new value is written the way `write` writes it, in the
style of the place it goes: on one line when the old value sat on its key's line, as a block when it sat below.

## Compare data, edit text

`set` decides what changed by comparing data, not text. It decodes the file with the schema, puts the new values over
the data, encodes both, and compares the encoded data. Only a key whose encoded value differs is touched. So a value
written in an unusual but valid way, such as `'yes'` in single quotes, keeps its text until the caller sets it to
something else. Setting a value to what the file already holds changes nothing, and the text comes back as it came.

## Check after the edit

Editing YAML text is harder than writing it. An anchor (`&x`) on a value can be used by another key (`*x`), so
replacing the value changes the other key too. A value can end in a place the parser does not expect.

Rather than reason about every case up front, `set` reads its own result again before it gives any text back. The
edited block must read clean, must read as the old data with only the set keys changed, and must pass the schema. If
not, the call fails with reason `edit` or `schema` and gives no text. The caller never gets a file that says something
it did not ask for.

## What `set` leaves to `write`

`set` never removes a key and never reaches below the top level. Both would mean deciding what happens to the text
around the key, and the comments in it, with no right answer. To remove a key, or to fix a file the schema refuses,
the caller writes the frontmatter whole with `write`.

## What this cannot tell you

The exact rules for where new text goes are in [`set`](../reference/Frontmatter.md#set) in the reference. Steps are in
[set a value and keep the rest](../how-to/set-a-value.md).
