# List your first records

You will give a repo one record kind, write one record, and read them with `kalfa records`. It takes about ten minutes.
You need a repo with a `.git` folder, Node, and pnpm.

## 1. Install

At the repo's root:

```sh
pnpm add --save-dev @kalfa/cli @kalfa/records effect
```

`@kalfa/cli` gives the `kalfa` command, and it finds `records` because the root's `package.json` now lists
`@kalfa/records`.

## 2. Name a kind

Make `.kalfa/kalfa.toml` with one kind. A **kind** is a folder of Markdown files that share a purpose, and its **prompt**
says what goes in one.

```text
[records]

[[records.kinds]]
name = "runbooks"
path = ".kalfa/runbooks/"
summary = "summary"
prompt = "One file per operation done by hand."
```

`summary = "summary"` says each record's one-line summary is the `summary` value of its frontmatter.

## 3. Write a record

Make `.kalfa/runbooks/rotate-a-key.md`:

```text
---
summary: How to rotate a leaked key, and when to do it.
---

# Rotate a key

Steps go here.
```

## 4. Read them

```sh
pnpm exec kalfa records
```

prints one line per kind: its name, its folder and its prompt, joined by tabs.

```text
runbooks	.kalfa/runbooks/	One file per operation done by hand.
```

```sh
pnpm exec kalfa records runbooks
```

prints the kind's prompt, then one line per record: its path from the repo's root and its summary.

```text
One file per operation done by hand.
.kalfa/runbooks/rotate-a-key.md	How to rotate a leaked key, and when to do it.
```

Delete the `summary` line from the record and run it again. The record keeps its line, with an empty summary, and
`kalfa` prints an error, `records/no-summary`, on standard error and ends with exit code 1.

## What you did

- You named a kind in `.kalfa/kalfa.toml`, and a folder became a list an agent can scan.
- You read the list with two verbs, and saw a record with no summary reported instead of hidden.

The [how-to guides](../how-to/index.md) cover each next job, and the [reference](../reference/index.md) lists every rule.
