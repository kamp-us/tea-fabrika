# Give a package its own kinds

A package that keeps its own notes names them in its own file, so the file moves with the package.

1. Add `.kalfa/kalfa.toml` inside the package's folder, such as `packages/app/.kalfa/kalfa.toml`:

```text
[records]

[[records.kinds]]
name = "notes"
path = ".kalfa/notes/"
summary = "summary"
prompt = "One file per thing a person on this package should know."
```

2. Write the path from the folder that holds the file. The kind's folder is `packages/app/.kalfa/notes/` from the
   root, and the file keeps working when the package moves.
3. Run `kalfa records` from inside `packages/app/`. It lists the root's kinds, then that file's. From another folder it
   lists the root's kinds alone.

`kalfa` finds the `records` subcommand from the nearest `package.json`, so the package, or a folder above it, must list
`@kalfa/records` as a dependency.
