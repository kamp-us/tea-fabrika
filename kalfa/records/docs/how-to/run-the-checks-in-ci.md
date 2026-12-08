# Run the checks in CI

1. List `@kalfa/cli` and `@kalfa/records` as dependencies of the package that runs the check, so its `kalfa` finds the
   subcommand.
2. Add a script, and run it from CI:

```sh
pnpm exec kalfa records check
```

3. Read the result by exit code: 0 for nothing to say or warnings only, 1 for one or more errors. Findings are printed
   on standard error, one line each.

To run one check, name it: `kalfa records check map` or `kalfa records check runbook`.

The checks read the tracked files from `git ls-files -s` in the working folder, so run them in the repo's root and on
a checkout that holds the files. `check` reads no settings, so a broken `[records]` table never stops it.
