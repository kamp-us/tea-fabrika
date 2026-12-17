# CI's numbers live in the workflow that uses them

3173 chose a reviewed, versioned settings file over the `CI_CONFIG` repository variable. The file held `{}`, and a
315-line reader with 781 lines of tests filled in 13 defaults; in the 100 failed runs the research for 3613 read, its
step failed 0 times. We decided that each CI number is written in the workflow step or job that uses it, with its
reason in a comment beside it. The workflow files are reviewed and versioned like the file was, and a change to them
needs a person's yes (3625), so 3173's reason holds with no file and no reader.

## Considered Options

- Keep `config.json` and its reader: a custom check guarding a file of defaults, with no catch on record.
- Repository variables (`vars`): set by hand outside review, which 3173 refused.

## Consequences

- A number used in two places is written twice, or once as workflow `env` where GitHub lets a step read it (a job's
  limit cannot). The relations the reader checked (tasks times workers at most the runner's 4 cores; a step's limit
  under its job's) are comments beside the numbers; nothing checks them.
- CI's numbers are the one place a limit is not a setting read through `@kalfa/config`.
- fabrikalfa's `CI_CONFIG` write no longer checks the value against CI's schema, only GitHub's size limit: nothing
  reads the variable.
