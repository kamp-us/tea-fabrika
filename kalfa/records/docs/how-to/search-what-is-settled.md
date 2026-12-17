# Search what is settled

1. Pick two or three wordings for the thing you are about to plan or ask: its name, an old name, a number.
2. Run the search:

   ```text
   kalfa records search shelf 0042
   ```

3. Read the output, one group per kind, then the deleted records:

   ```text
   [decisions]
   .kalfa/decisions/0213-one-shelf-per-team.md	7	One shelf per team, and each team names its own
   3 more
   [deleted records]
   .kalfa/decisions/0042-shelves-are-shared.md	a1b2c3d	git show a1b2c3d^:.kalfa/decisions/0042-shelves-are-shared.md
   ```

4. Read every hit. When one says a thing was dropped or moved, read the ticket it names.

A kind's line is the record's path, how many times the wordings occur in it, and its summary. Records whose summary
holds a wording come first. A deleted line is the old path, the commit that deleted it, and the command that prints
its last text: run it to read the record.

To see every line of a group, raise the cap for one run: `kalfa records search --search.lines 1000 shelf`. To leave the
deleted records out, add `--search.deleted false`.

## Your own kinds

Notes you keep for one repo outside it can be searched too. In your own `~/.kalfa/kalfa.toml`, name the repo by one of
its git remotes and the folders under your home that hold the notes:

```text
[[records.repos]]
remote = "github.com/kamp-us/tea-fabrika"

[[records.repos.kinds]]
name = "notes"
path = "~/notes/"
prompt = "My own notes on this repo."
```

The search reads them after the repo's kinds, when the repo's remote matches in any spelling (`git@host:o/r.git`,
`https://host/o/r`). `kalfa records` and `kalfa records <kind>` never list them.
