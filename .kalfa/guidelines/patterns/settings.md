---
summary: How a person, a repo, a test and an agent set a choice in fabrika, what counts as a setting, which source wins, and what a wrong value shows.
---

**Approved 2026-12-06.** Carries the design approved on 2026-10-05, 2026-10-30 and 2026-11-10, in today's words.

How a person, a repo, a test and an agent set a choice in fabrika: what is a setting and what never is, how a setting
is declared, which source wins, and what a person sees when a value is wrong. The words are the
[Configuration glossary](../../../kalfa/config/GLOSSARY.md)'s. [Configuration](../../../kalfa/config/README.md)
holds the engine. Keys and themes have their own files, on [keys](../foundations/keys.md) and
[themes and design language](../foundations/themes-and-design-language.md). The trace records the
[retired settings host](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/node/settings).

```text
one start, traced in the retired app
read     .fabrika/fabrika.toml            the repo configuration: fabrika-version first, then the whole file
read     ~/.fabrika/fabrika.toml          the user configuration, checked whole; line 5: instance.port = 70000
stop     ~/.fabrika/fabrika.toml, line 5: instance.port = 70000 is not a port.
         A port is a whole number from 1 to 65535. The instance did not start.
fix      port = 18800, start again
record   the start's entry holds every value in force and their hash
$ fabrika settings
         instance.port   18800   ~/.fabrika/fabrika.toml:5
```

## Principles

- **A choice is a setting, and a few things never are.** A number, a name or a pick between tested paths that two
  people or two repos could want differently is a setting.
- **Unsure is a setting, for a while.** When we cannot tell which of two paths is right, both ship behind a setting,
  and which value each person runs is recorded. An experiment's setting comes out once the data decides; a preference
  stays (2026-11-08).
- **Declared once; everything else comes from the declaration.** The file key, the environment variable, the flag, the
  print, the editor's schema, the reference and the error all come from one place.
- **An empty file works.** Nothing has to be set to start.
- **Every value says where it came from.**
- **A wrong value stops, in words, at the key.**

## Rules

### What is a setting

- **Designed.** A plan asks of each new choice "is this a setting?", and a no costs one line of why. These are never
  settings: the order of a flow's steps, a wall (a check, an approval, an answer only a person gives), a secret, an
  identity or a founding fact, state that changes as things run, one process telling another, the home folder itself,
  a security limit such as the email code's tries, and a constant nobody would choose differently.
- **Designed.** A value with no sane default is a founding fact, asked once when the project is founded and written on
  the ledger, not a setting.

### Declaring a setting

- **Built.** A setting is declared once, with its name, schema, default, a sentence a person reads, its file scope (the
  user configuration, the repo configuration, or both; never empty) and whether it is a live or a restart setting.
- **Built.** The JSON Schema of each file and the reference page are made from the declarations alone.
- **Designed.** Each schema and the reference are committed, and a test fails when a committed copy no longer matches
  the declarations. For a file several packages share, the committed schema is the joined one that `config schema`
  prints (decided 2026-11-10, kept by `@kalfa/config`'s
  [how-to](../../../kalfa/config/docs/how-to/schema-and-reference.md) of 2026-12-04). The retired app committed neither.
- **Designed.** A key is one short word where it fits (`port`), kebab-case when it cannot (`fabrika-version`), and does
  not repeat what its type says. The environment variable is the path with `FABRIKA_` in front, constant-cased:
  `FABRIKA_INSTANCE_PORT`.
- **Built.** A byte size is written with its unit, such as `"64 KiB"` or `"1 GB"`. A bare number is refused.
- **Designed.** A program's settings belong to its pack, under `[pack.<name>.settings]`, declared by the pack as one
  setting group. A program reads only its own pack's settings. The core pack's are `[pack.fabrika.settings]`.
  A program has no settings of its own ([decision 3430](../../decisions/3430-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md),
  decided 2026-12-06).

### Which value wins

- **Built.** For each key: a flag, then an environment variable, then the repo configuration, then the user
  configuration, then the default. A person who wants another value for one repo uses a flag or the environment.
- **Built.** An empty file, or none, gives every default.
- **Designed.** `fabrika settings` prints each setting, its value, its origin with file and line, its default and its
  sentence. It reads the user configuration; the repo configuration joins it when a repo is open.
- **Designed.** Both files may list packs, joined by name; on a name both list, the repo's table wins.

### When a value is wrong

- **Designed.** At start, a wrong value, an unknown key, or a key outside its file's scope stops the start with one
  message: the file, the line, the key, what it should be, and "The instance did not start." An unknown key's value is
  never printed.
- **Designed.** An unknown key gets "Did you mean" only for a key that file may set. A key that file may not set gets its
  own message, which says where it may be set instead.
- **Designed.** The repo configuration may name the oldest fabrika it works with, `fabrika-version`, read before anything
  else. An older fabrika says "This repo needs fabrika 0.4.0 or newer", never an unknown-key error.
- **Designed.** While running, a bad save keeps the last good values and says why. A changed restart setting says it
  applies at the next start.

### Read at the edge, and recorded

- **Built.** The start code reads the files and hands values in; a process that cannot read files starts from a
  snapshot. A restart setting is fixed for a process's life; a live setting's new value arrives as an input.
- **Designed.** Each start records the values in force and their hash. Paths are written from `~` or the repo root, never
  as a machine's own path.
- **Designed.** Each new hash of the user configuration that the hands see is a ledger fact, with who wrote it, so "who
  changed it, when" is kept while the file stays the source.
- **Designed.** An agent sets values through flags or its own home's file. It has no permission to write the repo's
  `.fabrika/` or a person's file unless its human grants it. That is a Permissions check, the same for every caller
  ([decision 3427](../../decisions/3427-people-and-agents-are-equal-callers.md), decided 2026-12-06), not a rule that refuses agents.
- **Designed.** A settings program in a pane, with search, comes when the window has programs. Every field's error is
  in text (WCAG 3.3.1).

## What this page cannot tell us

- Nobody but its builders has used it; the design was picked from reading and one editor probe.
- Whether a strict load still hurts two people on two versions when one forgets to raise `fabrika-version`.
- Whether joining pack tables by name surprises anyone; packs in a file are refused today.
- No screen reader has heard an error message or a settings program.
