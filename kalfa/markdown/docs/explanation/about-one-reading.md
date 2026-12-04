# About one reading

The central idea of this package: there is one way to read frontmatter and one way to write it, and they agree. What
`write` gives, `read` gives back, and nothing else in a program decides how that YAML is read. This page is about why.

## Text in, data out, and back

A Markdown file with frontmatter is two things at once. People read and edit it as text. Code reads its top as data.
The package sits on that line: it turns text into data and data into text, and does nothing else. It does not know
what a file means. A schema the caller passes says what the data holds, and the package checks the data against it in
both directions.

That is why every call takes text and gives text or data. The package reads no file and writes none, logs nothing and
prints nothing. The caller already knows where the text came from: a file on disk, a comment from an API, a test's
string. Keeping input and output out of the package means it runs the same in a command, a server and a test, and
there is no file system to fake.

## One YAML reading for both directions

YAML can be read many ways. Older YAML reads `yes`, `on` and `no` as true and false, `2026-11-22` as a date, and
`0146` as an octal number. Different libraries pick different defaults. A program that reads with one set of rules
and writes with another loses data quietly: a text `"0146"` written without quotes comes back as the number 146.

So the package fixes one reading, YAML 1.2's core schema, and uses it for `read`, `write` and `set` alike. In it, only
`true`, `false`, `null`, `~` and plain numbers are typed. Everything else is text. `write` knows the same rules, so
it quotes exactly the texts that would read back as another type. The round trip holds by construction, not by luck.

## The data is JSON

YAML can hold more than JSON: sets, dates, anchors, keys that are lists. The package refuses all of those. The data
must be a JSON object, a map of text keys to JSON values.

Two things follow. A schema written for JSON sees exactly what the file says, with no hidden type the YAML library
made along the way. And the same data can go to an API, a database or another file format without a second
conversion. A field whose real type is not JSON, such as a `Date`, still works: the caller passes
`Schema.toCodecJson` of its schema, and the schema, not the YAML library, owns the conversion.

## Refuse rather than guess

When something is wrong, the package fails with a typed error and gives no text. A warning from the YAML library is
an error here. A file whose data the schema refuses is never read as half its data. This keeps a bad file loud: a
caller sees the reason, the line and the field, and can decide what to do.

## What this cannot tell you

This page says why the reading is fixed. It does not list its rules: [the reading](../reference/Frontmatter.md#the-reading)
in the reference does. It also does not cover the body: see [about the body](./about-the-body.md).
