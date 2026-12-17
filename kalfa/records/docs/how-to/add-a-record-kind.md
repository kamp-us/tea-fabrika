# Add a record kind

1. Open the repo's `.kalfa/kalfa.toml` and add a `[[records.kinds]]` table under `[records]`:

```text
[[records.kinds]]
name = "decisions"
path = ".kalfa/decisions/"
summary = "summary"
prompt = "One decision per file: the choice, why, and what it costs."
```

2. Pick the fields by these rules:
   - `name` is a lowercase word with single hyphens, never `list` or `search`, and no other kind in the repo has it.
   - `path` is written from the folder that holds the file, which is the repo's root for the root's file. It ends in `/`,
     has no `./`, and no kind's folder sits inside another's.
   - Or, when the records sit beside the code they describe, write `files` in place of `path`: a list of globs from the
     same folder, such as `files = ["**/GLOSSARY.md"]`. A glob that starts with `!` leaves files out. A kind writes one of
     the two, never both.
   - `summary` names the frontmatter value that is each record's summary. Leave it out to use the text of the body's
     first level-one heading.
   - `prompt` says in plain words what goes in a record of this kind and how to write one. It is the one place that
     says so.
3. Run `kalfa records`. The new kind is in the list. Run `kalfa records decisions` to check that each record has a
   summary.

A key the kind does not name stops the start, at its line. A name or a folder that clashes with another kind stops it too.
